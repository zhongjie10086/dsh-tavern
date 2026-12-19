import { createBackgroundTaskFrame } from './agent-input-frame.js'
import {
  CHARACTER_DESIGN_READ_TOOL,
  CHARACTER_DESIGN_READ_TOOL_NAME,
  CHARACTER_DESIGN_SAVE_TOOL,
  CHARACTER_DESIGN_SAVE_TOOL_NAME
} from './character-design-document.js'
import { variableDiagnosticSummary } from './mvu-diagnostics.js'
import { normalizeBackgroundTasks } from './tavern-settings.js'
import { POSTURE_SUBMIT_TOOL, POSTURE_SUBMIT_TOOL_NAME, normalizePostureSubmission } from './posture-submission.js'
import {createLedgerSubmission,LEDGER_SUBMIT_TOOL,LEDGER_RULES,ledgerContext} from './story-ledger.js'
import { resolveRuntimeMacroText } from './runtime-content-projection.js'

export const MVU_SUBMIT_UPDATE_TOOL_NAME = 'mvu_submit_update'

// Keep the provider-facing schema flat: some OpenAI-compatible gateways narrow
// arbitrary JSON unions to a single primitive type. Decode values at our boundary.
// (upstream 01d10e39)
const operationSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    op: { type: 'string', enum: ['replace', 'insert', 'add', 'delta', 'remove', 'move'] },
    path: { type: 'string' },
    valueJson: { type: 'string', description: 'replace/insert/add/delta 必填：实际值的 JSON 编码字符串。例如数字编码为 999995，布尔编码为 false，对象编码为 {"名称":"长剑"}；字符串值须包含 JSON 双引号。delta 必须编码有限数字。remove/move 不需要此字段。' },
    from: { type: 'string', description: '仅 move 必填：来源绝对路径。' }
  },
  required: ['op', 'path']
}

export const MVU_SUBMIT_UPDATE_TOOL = Object.freeze({
  name: MVU_SUBMIT_UPDATE_TOOL_NAME,
  description: [
    '提交本轮正文确认的变量变化，以返回的实际执行校验结果为准。变量通过本工具提交，不在回复中输出 XML 变量协议；人物卡中的变量含义、更新条件和校验规则仍须遵守。',
    '所有写入值使用 valueJson 提交 JSON 编码字符串，不使用 value；对象必须编码完整对象，数字不能用布尔值代替。',
    '最多提交三次。若 ok=false 且 retryable=true，读取 error、failures 和 runtimeDiagnostics，根据 currentVariables 与变量结构修正完整 operations 后重试，不要原样反复提交。',
    'rolledBack=true 表示整批修改未保存，可以基于原快照重新提交完整更新；不得用空 operations 掩盖尚未修复的失败。',
    '返回 ok=true 或 retryable=false 后停止调用本工具，不能重复执行已成功的变量更新，也不能绕过人物卡校验。'
  ].join('\n'),
  parameters: Object.freeze({
    type: 'object',
    additionalProperties: false,
    properties: {
      operations: {
        type: 'array',
        description: '官方 MVU JSON Patch 方言。path/from 使用完整变量快照中的绝对路径（例如 /stat_data/角色/好感度）；有变化时提交完整 operations，没有变化时提交空数组。',
        items: operationSchema
      }
    },
    required: ['operations']
  })
})

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function sameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

// Prompt-only projection. Never strip the authoritative Frame or the runtime's
// validation/persistence data. MVU's display/delta roots are derived mirrors;
// its schema is sent once in the dedicated structure section instead.
function promptVariables(value) {
  const variables = clone(object(value))
  if (variables.stat_data !== null && typeof variables.stat_data === 'object' && !Array.isArray(variables.stat_data)) {
    delete variables.schema
    delete variables.display_data
    delete variables.delta_data
  }
  return variables
}

function retryPromptState(variables, initialSchema) {
  const schema = object(variables && variables.schema)
  return {
    currentVariables: promptVariables(variables),
    // Initial schema is already in context. If validation produced a new one,
    // retain it for correction rather than silently applying the old contract.
    ...(Object.keys(schema).length > 0 && !sameValue(schema, initialSchema) ? { variableSchema: clone(schema) } : {})
  }
}

function pointerSegment(value) {
  return str(value).replaceAll('~', '~0').replaceAll('/', '~1')
}

function displayValue(value) {
  if (value === undefined) return '（不存在）'
  if (typeof value === 'string') return value
  const text = JSON.stringify(value)
  return text === undefined ? str(value) : text
}

function diffValues(before, after, path = '', result = []) {
  if (sameValue(before, after) || result.length >= 200) return result
  const beforeObject = before !== null && typeof before === 'object'
  const afterObject = after !== null && typeof after === 'object'
  if (beforeObject && afterObject && Array.isArray(before) === Array.isArray(after)) {
    const keys = new Set(Array.isArray(before)
      ? Array.from({ length: Math.max(before.length, after.length) }, function (_value, index) { return String(index) })
      : Object.keys(before).concat(Object.keys(after)))
    for (const key of keys) diffValues(before[key], after[key], path + '/' + pointerSegment(key), result)
    return result
  }
  result.push({
    operation: before === undefined ? 'insert' : (after === undefined ? 'delete' : 'set'),
    path: path || '/',
    before: displayValue(before),
    after: displayValue(after)
  })
  return result
}

function pointerSegments(pointer) {
  return str(pointer).split('/').slice(1).map(function (segment) {
    return segment.replaceAll('~1', '/').replaceAll('~0', '~')
  })
}

function variablesPointer(pointer) {
  const segments = pointerSegments(pointer)
  if (segments[0] === 'stat_data') return '/' + segments.map(pointerSegment).join('/')
  return '/stat_data/' + segments.map(pointerSegment).join('/')
}

function valueAtPointer(value, pointer) {
  let current = value
  for (const segment of pointerSegments(pointer)) {
    if (current === null || current === undefined || !Object.prototype.hasOwnProperty.call(Object(current), segment)) {
      return { exists: false, value: undefined }
    }
    current = current[segment]
  }
  return { exists: true, value: current }
}

function pathsOverlap(left, right) {
  return left === right || left.startsWith(right + '/') || right.startsWith(left + '/')
}

function operationPointers(operation) {
  if (operation.op === 'move') return [variablesPointer(operation.from), variablesPointer(operation.path)]
  const target = variablesPointer(operation.path)
  if ((operation.op === 'insert' || operation.op === 'add') && target.endsWith('/-')) {
    return [target.slice(0, -2)]
  }
  return [target]
}

function operationNeedsMutation(operation, before) {
  const target = valueAtPointer(before, variablesPointer(operation.path))
  if (operation.op === 'remove') return target.exists
  if (operation.op === 'move') return valueAtPointer(before, variablesPointer(operation.from)).exists
  if (operation.op === 'delta') return operation.value !== 0
  return !target.exists || !sameValue(target.value, operation.value)
}

/** Attribute final state changes to submitted operations and expose silent runtime rejection. */
function auditMvuSettlement(before, after, operations) {
  const allChanges = diffValues(before, after)
  const claimed = new Set()
  const failures = []
  for (const operation of operations) {
    const pointers = operationPointers(operation)
    const matches = []
    for (let index = 0; index < allChanges.length; index++) {
      if (pointers.some(function (pointer) { return pathsOverlap(allChanges[index].path, pointer) })) {
        matches.push(index)
        claimed.add(index)
      }
    }
    if (matches.length === 0 && operationNeedsMutation(operation, before)) {
      failures.push({
        operation: operation.op,
        path: operation.path,
        message: '未观察到对应变量变化；请通过“日志”导出执行记录'
      })
    }
  }
  return {
    changes: allChanges.filter(function (_change, index) { return claimed.has(index) }),
    sideEffects: allChanges.filter(function (_change, index) { return !claimed.has(index) }),
    failures
  }
}

function assertPointer(value, label) {
  const pointer = str(value)
  if (pointer === '' || pointer[0] !== '/') throw new Error(label + ' 必须是 JSON Pointer')
  return pointer
}

function stripTaggedBlock(value, name) {
  return value.replace(new RegExp('<' + name + '\\b[^>]*>[\\s\\S]*?<\\/' + name + '\\s*>', 'gi'), '')
}

function stripHtmlFences(value) {
  return value.replace(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*(?:html?|xhtml)(?:[ \t][^\r\n]*)?\r?\n[\s\S]*?^[ \t]{0,3}\1[ \t]*$/gim, '')
}

/** Extract only confirmed story prose from one final foreground response. */
export function extractMvuStoryText(value) {
  let text = str(value)
  text = stripTaggedBlock(text, 'UpdateVariable')
  text = stripTaggedBlock(text, 'visual_cards')
  text = stripHtmlFences(text)
  text = text.replace(/<StatusPlaceHolderImpl\s*\/?>/gi, '')
  text = text.replace(/<StatusPlaceholder\s*\/?>/gi, '')
  text = text.replace(/(?:[ \t]*\r?\n){3,}/g, '\n\n').trim()
  if (text === '') throw new Error('本轮最终回复剔除控制协议后没有可用于变量结算的剧情正文')
  return text
}

function normalizeOperation(raw, index) {
  const operation = object(raw)
  const op = str(operation.op).trim().toLowerCase()
  const label = '变量操作 #' + (index + 1)
  if (!['replace', 'insert', 'add', 'delta', 'remove', 'move'].includes(op)) throw new Error(label + ' 的 op 不受支持')
  const normalized = { op, path: assertPointer(operation.path, label + ' path') }
  if (op === 'move') {
    normalized.from = assertPointer(operation.from, label + ' from')
    return normalized
  }
  if (op === 'remove') return normalized
  let value
  if (Object.hasOwn(operation, 'valueJson')) {
    if (Object.hasOwn(operation, 'value')) throw new Error(label + ' 不得同时提交 valueJson 和 value')
    if (typeof operation.valueJson !== 'string') throw new Error(label + ' 的 valueJson 必须是 JSON 编码字符串')
    try {
      value = JSON.parse(operation.valueJson, (_key, item) => {
        if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('非有限数字')
        return item
      })
    } catch {
      throw new Error(label + ' 的 valueJson 不是有效 JSON（数字必须有限）')
    }
  } else {
    // Pending deliveries and older in-flight callers already store decoded values.
    if (!Object.hasOwn(operation, 'value')) throw new Error(label + ' 缺少 valueJson（旧格式 value）')
    value = operation.value
  }
  if (op === 'delta' && (typeof value !== 'number' || !Number.isFinite(value))) {
    throw new Error(label + ' 的 delta value 必须是有限数字')
  }
  normalized.value = clone(value)
  return normalized
}

/** Validate and normalize the single tool submission before any runtime effect. */
export function normalizeMvuToolSubmission(value) {
  const input = object(value)
  if (!Array.isArray(input.operations)) throw new Error('mvu_submit_update 缺少 operations 数组')
  // Older callers may still include `analysis`; it is intentionally ignored.
  return {
    operations: input.operations.map(normalizeOperation)
  }
}

function valueKind(value) {
  return Array.isArray(value) ? '列表' : value !== null && typeof value === 'object' ? '对象' : typeof value === 'number' ? '数字' : typeof value === 'boolean' ? '布尔值' : value === null ? '空值' : '文本'
}
// A replace that changes a field's shape (list <-> text <-> object) makes MVU's
// schema diverge and the card's view mis-render. Let the agent fix it and retry.
// (upstream a51ad3b0 shape check; list elements from a15ec319)
function assertMvuValueKinds(operations, variables) {
  const root = object(variables)
  const compatible = (before, after) => before === after || (before === '数字' && after === '文本') || (before === '文本' && after === '数字')
  const elementKind = list => {
    const kinds = [...new Set(list.map(valueKind))]
    return kinds.length === 1 ? kinds[0] : null
  }
  function lookup(keys) {
    let target = keys[0] === 'stat_data' ? root : object(root.stat_data)
    for (const key of keys) {
      if (target === null || typeof target !== 'object' || !Object.hasOwn(target, key)) return { found: false }
      target = target[key]
    }
    return { found: true, target }
  }
  const fail = (index, path, before, after, element) => {
    throw new Error('变量操作 #' + (index + 1) + ' 类型不一致：' + path + (element ? ' 的列表元素' : '') + ' 当前是' + before + '，提交的是' + after + '；请按原类型提交（列表用 JSON 数组，元素与已有元素同形）')
  }
  for (const [index, operation] of operations.entries()) {
    if (!['replace', 'insert', 'add'].includes(operation.op)) continue
    const keys = operation.path.split('/').slice(1).map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'))
    const self = lookup(keys)
    if (operation.op === 'replace' && self.found && self.target !== null) {
      const before = valueKind(self.target), after = valueKind(operation.value)
      if (!compatible(before, after)) fail(index, operation.path, before, after, false)
      // Elements of a list keep the shape of the existing ones (MVU infers the element schema).
      if (Array.isArray(self.target) && Array.isArray(operation.value) && self.target.length) {
        const kind = elementKind(self.target)
        const bad = kind && operation.value.find(item => !compatible(kind, valueKind(item)))
        if (bad !== undefined && kind) fail(index, operation.path, kind, valueKind(bad), true)
      }
      continue
    }
    // Inserting into a list: the new element matches its siblings.
    const parent = lookup(keys.slice(0, -1))
    if (parent.found && Array.isArray(parent.target) && parent.target.length && (keys.at(-1) === '-' || /^\d+$/.test(keys.at(-1)))) {
      const kind = elementKind(parent.target)
      if (kind && !compatible(kind, valueKind(operation.value))) fail(index, operation.path, kind, valueKind(operation.value), true)
    }
  }
}

function resolveMvuValueMacros(value, input) {
  if (typeof value === 'string') {
    return resolveRuntimeMacroText(value, {
      charName: input.charName,
      macroState: input.macroState
    }).text
  }
  if (Array.isArray(value)) return value.map(item => resolveMvuValueMacros(item, input))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveMvuValueMacros(item, input)]))
  }
  return value
}

function resolveMvuSubmissionMacros(submission, input) {
  return {
    operations: submission.operations.map(operation => Object.hasOwn(operation, 'value')
      ? { ...operation, value: resolveMvuValueMacros(operation.value, input) }
      : operation)
  }
}

// DSH exposes paths against the complete variable snapshot so Agent input,
// diagnostics, and receipts share one unambiguous namespace. Official MVU
// already applies JSON Patch commands to `variables.stat_data`, so its wire
// protocol must not receive that root a second time. Keep accepting legacy
// relative paths because persisted pending submissions may still contain them.
function officialMvuPointer(pointer) {
  if (pointer === '/stat_data') return ''
  return pointer.startsWith('/stat_data/') ? pointer.slice('/stat_data'.length) : pointer
}

function officialMvuOperations(operations) {
  return operations.map(function (operation) {
    const wire = { ...operation, path: officialMvuPointer(operation.path) }
    if (operation.op === 'move') wire.from = officialMvuPointer(operation.from)
    return wire
  })
}

/** Convert a validated tool call into the canonical protocol understood by official MVU. */
export function formatMvuUpdateCommand(value) {
  const submission = normalizeMvuToolSubmission(value)
  return [
    '<UpdateVariable>',
    '<JSONPatch>',
    JSON.stringify(officialMvuOperations(submission.operations), null, 2),
    '</JSONPatch>',
    '</UpdateVariable>'
  ].join('\n')
}

export function createMvuBackgroundTaskFrame(input = {}) {
  const currentVariables = clone(object(input.currentVariables))
  const variableSchema = clone(object(input.variableSchema || currentVariables.schema))
  const storyText = extractMvuStoryText(input.storyText)
  const messageId = Number(input.messageId)
  const swipeId = Number(input.swipeId)
  if (!Number.isInteger(messageId) || messageId < 0) throw new Error('变量结算 messageId 无效')
  if (!Number.isInteger(swipeId) || swipeId < 0) throw new Error('变量结算 swipeId 无效')
  return createBackgroundTaskFrame({
    frameId: str(input.operationId),
    chatId: input.chatId,
    branchId: input.branchId,
    basedOnRevision: input.basedOnRevision,
    taskType: 'mvu-variable-settlement',
    trigger: {
      operationId: str(input.operationId),
      messageId,
      swipeId,
      storyDigest: str(input.storyDigest)
    },
    foregroundOutput: { storyText },
    authoritativeState: { currentVariables, variableSchema,ledger:input.ledger || null },
    taskRules: {
      updateRules: Array.isArray(input.updateRules) ? input.updateRules.map(str).filter(Boolean) : [],
      backgroundTasks: normalizeBackgroundTasks(input.backgroundTasks),
      updateOnlyFromStory: true
    },
    outputContract: { tool: MVU_SUBMIT_UPDATE_TOOL_NAME, required: true, singleCommit: true, maxToolCalls: 3 }
  })
}

// Group only byte-identical sibling schemas. Explicit false, absent flags,
// extension fields and template payloads are distinct in imported schemas.
// Never interpret properties inside templates or arbitrary extension data.
function groupSchema(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node
  if (Object.hasOwn(node, '$group')) return null
  const result = { ...node }
  if (node.type === 'array' && node.elementType) {
    result.elementType = groupSchema(node.elementType)
    if (result.elementType === null) return null
  }
  const fields = node.properties
  if (node.type !== 'object' || !fields || typeof fields !== 'object' || Array.isArray(fields)) return result
  const groups = new Map()
  const properties = Object.create(null)
  for (const [key, field] of Object.entries(fields)) {
    const schema = groupSchema(field)
    if (schema === null) return null
    properties[key] = schema
    const signature = JSON.stringify(schema)
    if (!groups.has(signature)) groups.set(signature, { keys: [], schema })
    groups.get(signature).keys.push(key)
  }
  const shared = []
  for (const [signature, group] of groups) {
    if (group.keys.length < 2 || (group.keys.length - 1) * signature.length <= 24) continue
    shared.push(group)
    for (const key of group.keys) delete properties[key]
  }
  result.properties = properties
  if (shared.length) result.$group = shared
  return result
}

function promptSchema(schema) {
  const original = JSON.stringify(schema)
  if (original.length < 120) return original
  const grouped = groupSchema(schema)
  if (!grouped) return original
  const compressed = JSON.stringify({
    说明: '结构中每组 $group 的 keys 都是本层 properties 下的独立字段，各自完整采用该组 schema 的类型、模板和全部约束。$group 不属于变量路径。',
    结构: grouped
  })
  return compressed.length < original.length ? compressed : original
}

/** Stable, isolated input for one background provider request. */
export function projectMvuBackgroundRequest(frame) {
  if (!frame || frame.taskType !== 'mvu-variable-settlement') throw new Error('不是 MVU 变量结算 Frame')
  const state = object(frame.authoritativeState)
  const output = object(frame.foregroundOutput)
  const rules = object(frame.taskRules)
  const tasks = normalizeBackgroundTasks(rules.backgroundTasks)
  const updateRules = Array.isArray(rules.updateRules) ? rules.updateRules : []
  return {
    messages: [{
      id: frame.frameId + ':story',
      role: 'assistant',
      regexPlacement: 2,
      content: [{ type: 'text', text: str(output.storyText) }],
      source: { kind: 'plugin', plugin: 'dsh-tavern', form: 'mvu-final-story' }
    }],
    turnContext: [
      '【当前变量快照】',
      JSON.stringify(promptVariables(state.currentVariables)),
      '【变量结构】',
      promptSchema(state.variableSchema || {}),
      ...(tasks.ledger?[ledgerContext(state.ledger)]:[]),
      ...(updateRules.length === 0 ? [] : ['【人物卡变量更新规则】', updateRules.join('\n\n')]),
      ...(tasks.characterDesign ? ['【人物设计（按需）】',
      '若本轮出现值得长期保留的重要人物，可先调用 skill 加载 tavern-character-design，再按 Skill 读取或保存人物档案。人物设计独立保存，不属于 MVU operations。'] : [])
    ].join('\n'),
    system: [
      '只根据【正文】中已经确认发生的事实结算变量，不得读取或推断玩家意图。',
      ...(tasks.ledger?[LEDGER_RULES]:[]),
      '不得根据旧轮剧情、隐藏思考、候选项或未发生事件更新变量。',
      ...(tasks.characterDesign ? ['若确实需要人物设计，在当前后台 Agent 内先加载 tavern-character-design 并调用人物档案工具；无需也不得创建另一个 Agent。完成后继续本轮结算。'] : ['本轮人物设计已关闭，不调用人物设计 Skill 或生成档案。']),
      tasks.posture ? '在同一次回复中同时调用 posture_submit 和 mvu_submit_update，分别提交本轮结束时可见的人物姿势与变量变化；两者互不依赖，无需等待前一个工具返回。不得在回复正文输出 JSON。' : '本轮姿势结算已关闭，不生成姿势；设定资料存在缺口时可先补查，再提交变量。',
      '本轮必须调用 mvu_submit_update；姿势和变量分别以各自工具返回结果为准，只补交未完成项。',
      '数值不确定时，合理即可，不要求必须精确。'
    ].join('\n'),
    tools: [...(tasks.posture ? [POSTURE_SUBMIT_TOOL] : []), ...(tasks.characterDesign ? [CHARACTER_DESIGN_READ_TOOL, CHARACTER_DESIGN_SAVE_TOOL] : []),...(tasks.ledger?[LEDGER_SUBMIT_TOOL]:[]), MVU_SUBMIT_UPDATE_TOOL]
  }
}

/** Own model/tool/runtime details behind one variable-settlement action. */
export function createMvuSettlementModule(options = {}) {
  if (!options.model || typeof options.model.run !== 'function') throw new Error('MVU Settlement 缺少后台模型 adapter')
  if (!options.runtime || typeof options.runtime.settleMvuUpdate !== 'function') throw new Error('MVU Settlement 缺少官方 Runtime adapter')
  const characterDesign = options.characterDesign
  const maxAttempts = Math.max(1, Math.min(3, Math.floor(Number(options.maxAttempts) || 3)))
  function taskFrame(input) {
    return createMvuBackgroundTaskFrame(input)
  }

  async function applySubmission(input, frame, submission, diagnosticId) {
    const applied = await options.runtime.settleMvuUpdate({
      receipt: 'target-variables',
      expectedBaseline: input.currentVariables,
      operationId: input.operationId,
      chatId: input.chatId, branchId: input.branchId, basedOnRevision: input.basedOnRevision,
      sessionId: input.sessionId, messageId: input.messageId, swipeId: input.swipeId,
      expectedLifecycleRevision: input.expectedLifecycleRevision, diagnosticId,
      storyText: frame.foregroundOutput.storyText,
      command: formatMvuUpdateCommand(submission),
      validate: ({ before, after }) => auditMvuSettlement(before, after, submission.operations)
    })
    if (applied.deferred === true || applied.stale === true) return { applied }
    const projected = applied.context?.messages?.[input.messageId]
    const after = clone(applied.rejected && applied.baseline ? applied.baseline : applied.targetVariables ?? projected?.variables ?? {})
    const audit = applied.validation || auditMvuSettlement(input.currentVariables, after, submission.operations)
    const rolledBack = applied.rejected === true
    const changes = rolledBack ? [] : audit.changes
    const sideEffects = rolledBack ? [] : audit.sideEffects
    const status = audit.failures.length > 0
      ? (changes.length > 0 ? 'partial' : 'error')
      : (changes.length > 0 ? 'updated' : 'unchanged')
    return { applied, after, audit, rolledBack, changes, sideEffects, status, effect: applied.effect }
  }

  async function resumeVariables(input = {}) {
    const frame = taskFrame(input)
    const submission = resolveMvuSubmissionMacros(normalizeMvuToolSubmission(input.submission), input)
    const diagnosticId = frame.frameId + ':resume'
    const outcome = await applySubmission(input, frame, submission, diagnosticId)
    if (outcome.applied.deferred === true) {
      return { frame, submission, variables: clone(input.currentVariables),
        receipt: { version: 1, status: 'pending', summary: '等待本地 MVU 执行器恢复', diagnosticId, changes: [], sideEffects: [], failures: [] } }
    }
    if (outcome.applied.stale === true) {
      return { frame, submission, receipt: { version: 1, status: 'stale', summary: '变量结算目标已经变化，迟到结果未写入。', diagnosticId, changes: [], sideEffects: [], failures: [] } }
    }
    return {
      frame, submission, variables: outcome.after, effect: outcome.effect,
      receipt: { version: 1, status: outcome.status, summary: '', diagnosticId,
        runtimeDiagnostics: outcome.applied.diagnostics || [], changes: outcome.changes,
        sideEffects: outcome.sideEffects, failures: outcome.audit.failures }
    }
  }

  async function settleVariables(input = {}) {
    let runtimeInput = { ...input }
    const frame = taskFrame(input)
    const request = projectMvuBackgroundRequest(frame)
    const tasks = normalizeBackgroundTasks(input.backgroundTasks)
    const ledger=createLedgerSubmission({enabled:tasks.ledger,current:input.ledger,turn:input.turn})
    let attempt = 0
    let result = null
    let feedback = null
    let posture = null
    let traceSessionId = str(input.persistentSessionId)
    let traceBoundary = null
    let diagnosticId = frame.frameId + ':attempt-1'
    let toolTail = Promise.resolve()
    let retryNotBefore = 0
    async function record(stage, details = {}) {
      try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, basedOnRevision: input.basedOnRevision, messageId: input.messageId, swipeId: input.swipeId, attempt, traceSessionId, stage, ...details }) } catch { /* Diagnostics must not change settlement behaviour. */ }
    }
    async function executeTool(call) {
      if(call?.name===LEDGER_SUBMIT_TOOL.name)return ledger.execute(call)
      if (call && (call.name === CHARACTER_DESIGN_READ_TOOL_NAME || call.name === CHARACTER_DESIGN_SAVE_TOOL_NAME)) {
        if (!tasks.characterDesign) return JSON.stringify({ ok: false, error: '人物设计已关闭' })
        if (!characterDesign || typeof characterDesign.execute !== 'function') {
          return JSON.stringify({ ok: false, retryable: false, error: '人物设计存储不可用，请继续完成姿势与变量结算' })
        }
        return await characterDesign.execute(input.chatId, call)
      }
      if (call && call.name === POSTURE_SUBMIT_TOOL_NAME) {
        if (!tasks.posture) return JSON.stringify({ ok: false, error: '姿势结算已关闭' })
        if (posture !== null) return JSON.stringify({ ok: true, alreadySubmitted: true })
        try {
          posture = normalizePostureSubmission(call.arguments, {
            charName: input.charName,
            macroState: input.macroState
          })
          return JSON.stringify({ ok: true })
        } catch (error) {
          return JSON.stringify({ ok: false, retryable: true, error: str(error && error.message || error) })
        }
      }
      // Serialize parallel calls too. Success or an unsafe-to-retry failure is terminal.
      if (feedback && (feedback.ok || !feedback.retryable)) return JSON.stringify(feedback)
      if (attempt >= maxAttempts) return JSON.stringify({ ...feedback, ok: false, retryable: false })
      attempt++
      diagnosticId = frame.frameId + ':attempt-' + attempt
      await record('start', { variables: variableDiagnosticSummary(runtimeInput.currentVariables) })
      let submission
      try {
        if (!call || call.name !== MVU_SUBMIT_UPDATE_TOOL_NAME) throw new Error('后台 Agent 调用了未授权的变量工具')
        submission = resolveMvuSubmissionMacros(normalizeMvuToolSubmission(call.arguments), input)
        assertMvuValueKinds(submission.operations, runtimeInput.currentVariables)
        if (feedback && submission.operations.length === 0) throw new Error('上一批更新未通过校验，请修正完整 operations，不能用空数组跳过失败')
      } catch (error) {
        await record('submission-rejected', { error: error.message, argumentKeys: Object.keys(object(call?.arguments)), operations: object(call?.arguments).operations })
        feedback = { ok: false, retryable: attempt < maxAttempts, rolledBack: true, error: error.message, currentVariables: promptVariables(runtimeInput.currentVariables), attemptsRemaining: maxAttempts - attempt }
        result = { variables: clone(runtimeInput.currentVariables), receipt: { version: 1, status: 'error',
          summary: feedback.error, diagnosticId, changes: [], sideEffects: [], failures: [{ message: feedback.error }] } }
        return JSON.stringify(feedback)
      }
      await record('submitted', { operations: submission.operations })
      let applied
      try {
        const waitMs = retryNotBefore - Date.now()
        if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
        applied = await applySubmission(runtimeInput, frame, submission, diagnosticId)
      } catch (error) {
        // A timeout or disk error may have an uncertain outcome; do not replay a delta.
        await record('failed', { error: str(error.message || error) })
        feedback = { ok: false, retryable: false, error: str(error.message || error), note: '执行或保存结果无法确认，停止自动重试以避免重复更新。' }
        result = { submission, receipt: { version: 1, status: 'error', summary: feedback.error, diagnosticId, changes: [], sideEffects: [], failures: [{ message: feedback.error }] } }
        return JSON.stringify(feedback)
      }
      if (applied.applied.deferred === true) {
        await record('deferred')
        feedback = { ok: false, retryable: false, deferred: true, error: '本地 MVU 执行器暂时不可用，已保存本次结算，恢复后自动继续。' }
        result = { variables: clone(input.currentVariables), submission,
          receipt: { version: 1, status: 'pending', summary: '等待本地 MVU 执行器恢复', diagnosticId, changes: [], sideEffects: [], failures: [] } }
        return JSON.stringify(feedback)
      }
      if (applied.applied.stale === true) {
        await record('stale')
        feedback = { ok: false, retryable: false, error: '变量结算目标已经变化，迟到结果未写入。' }
        result = { receipt: { version: 1, status: 'stale', summary: feedback.error, changes: [], sideEffects: [], failures: [] } }
        return JSON.stringify(feedback)
      }
      const after = applied.after
      const audit = applied.audit
      const rolledBack = applied.rolledBack
      if (rolledBack && applied.applied.retryable === true && Number.isSafeInteger(applied.applied.retryLifecycleRevision)) {
        runtimeInput = { ...runtimeInput, expectedLifecycleRevision: applied.applied.retryLifecycleRevision, currentVariables: after }
      }
      retryNotBefore = rolledBack ? Date.now() + Math.max(0, Math.min(3100, Number(applied.applied.retryAfterMs) || 0)) : 0
      const changes = applied.changes
      const sideEffects = applied.sideEffects
      const status = applied.status
      result = {
        variables: after, submission, effect: applied.effect,
        receipt: { version: 1, status, summary: '', diagnosticId,
          runtimeDiagnostics: applied.applied.diagnostics || [], changes, sideEffects, failures: audit.failures }
      }
      feedback = {
        ok: audit.failures.length === 0,
        retryable: rolledBack && applied.applied.retryable === true && attempt < maxAttempts,
        rolledBack, status, changes, failures: audit.failures,
        runtimeDiagnostics: applied.applied.diagnostics || [],
        ...(audit.failures.length === 0 ? {} : { error: '变量更新未通过校验；请根据具体错误修正。', ...retryPromptState(after, frame.authoritativeState.variableSchema) }),
        attemptsRemaining: maxAttempts - attempt
      }
      await record('result', { status, rolledBack, retryable: feedback.retryable, variables: variableDiagnosticSummary(after), changes, sideEffects, failures: audit.failures, runtimeDiagnostics: applied.applied.diagnostics || [] })
      return JSON.stringify(feedback)
    }
    let run = {}
    try {
      run = await options.model.run({
        task: 'settlement', persistent: true, persistentSessionId: traceSessionId, rewindTo: -1,
        onPersistentSessionReady: input.onPersistentSessionReady,
        selection: input.selection, messages: request.messages, turnContext: request.turnContext,
        system: [str(input.system).trim(), request.system].filter(Boolean).join('\n\n'),
        tools: request.tools, maxToolCalls: maxAttempts + 12,
        toolLimitMessage: '本轮后台工具调用过多，请停止额外查询；变量更新仍不得跳过校验。',
        stopToolsWhen: () => feedback !== null && (feedback.ok || !feedback.retryable) && (!tasks.posture || posture !== null) && ledger.complete,
        acceptWithoutText: () => result !== null && (!tasks.posture || posture !== null) && ledger.complete,
        temperature: 0.1, sessionId: input.sessionId, turn: Math.max(0, Number(input.turn) || 0), signal: input.signal,
        webSearchEnabled: input.webSearchEnabled === true,
        onToolCall(call) {
          const pending = toolTail.then(() => executeTool(call))
          toolTail = pending.catch(() => {})
          return pending
        }
      })
      traceSessionId = str(run.traceSessionId) || traceSessionId
      traceBoundary = Number.isSafeInteger(run.traceBoundary) ? run.traceBoundary : null
    } catch (error) {
      traceSessionId = str(error.traceSessionId) || traceSessionId
      await record('model-failed', { error: str(error.message || error) })
      // Never re-run the entire model task after a possible commit.
      if (!result || (error.cause?.code === 'BACKGROUND_MODEL_IDLE_TIMEOUT' && !['updated', 'unchanged'].includes(result.receipt?.status))) {
        error.traceSessionId = traceSessionId
        throw error
      }
    }
    await toolTail
    if (!result) {
      const error = new Error(feedback?.error || '后台 Agent 未调用 mvu_submit_update')
      error.traceSessionId = traceSessionId
      error.traceBoundary = traceBoundary
      throw error
    }
    if (tasks.posture && posture === null) {
      const error = new Error('后台 Agent 未提交有效姿势')
      error.traceSessionId = traceSessionId
      error.traceBoundary = traceBoundary
      throw error
    }
    if(!ledger.complete)throw new Error('后台 Agent 未调用 ledger_submit 提交台账变化')
    await record('finished', { status: result.receipt.status })
    return {
      frame,
      text: str(run.text),
      posture: posture?.posture,
      ledger:ledger.result,
      traceSessionId,
      traceBoundary,
      ...result
    }
  }

  return Object.freeze({ settleVariables, resumeVariables })
}
