import { readToolPage, TOOL_READ_PAGE_SCHEMA } from '../domain/tool-read-page.js'
import { normalizeResourcePath, resourceKind } from '../domain/file-resources.js'
import { assertWorldBookPatchFields } from '../domain/worldbook-resource.js'

export function registerResourcesTools({ tools, defineTool, chatForSession, str, worldBooks, readChatCard, presetEditor }) {
  tools.register(defineTool({
    name: 'tavern_read_worldbook',
    description: '在卡片设定对话中按编号、关键词或分页读取世界书正文。省略 path 时读取当前人物卡绑定的世界书。',
    parameters: {
      path: { type: 'string', description: '世界书相对路径；独立世界书为 worldbooks/...，人物卡内置世界书为 cards/...' },
      ref: { type: 'string', description: '目录中的条目编号，例如 entry:0' },
      query: { type: 'string', description: '可选关键词' },
      offset: { type: 'integer', description: '可选的 1 起始条目序号' },
      limit: { type: 'integer', description: '读取 1~10 条，默认 3' },
      charOffset: { type: 'integer', description: '所选条目文本的 1 起始字符偏移，续读使用上页 to + 1；保持条目筛选参数不变' },
      charLimit: { type: 'integer', description: '单页字符数，默认 6000，最多 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          revision: { type: 'string' },
          message: { type: 'string', required: true },
          name: { type: 'string', required: true },
          total: { type: 'integer', required: true },
          ...TOOL_READ_PAGE_SCHEMA
        }
      },
      render: function (_args, value) {
        const version = value.revision ? '【版本 ' + value.revision + '】' : ''
        if (!value.found) return [{ type: 'text', text: value.message + version }]
        return [{ type: 'text', text: version + '世界书《' + (value.name || '未命名') + '》· 共 ' + value.total + ' 条 · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字' + (value.done ? '（读取完成）' : '；续读 charOffset=' + (value.to + 1)) + '\n\n' + value.text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined) return { found: false, message: '尚未选择人物卡。', name: '', total: 0, ...readToolPage('') }
      if ((chat.mode || 'story') !== 'card') throw new Error('世界书只能在卡片工作台中读取')
      const requestedPath = str(args.path).trim()
      let record
      if (requestedPath !== '') {
        const normalized = normalizeResourcePath(requestedPath)
        const kind = resourceKind(normalized)
        if (kind !== 'worldbook' && kind !== 'card') throw new Error('世界书引用路径类型不正确')
        record = await worldBooks.get(kind === 'card' ? { kind: 'card', cardPath: normalized } : { kind: 'standalone', path: normalized })
      } else {
        if (str(chat.cardPath) === '') return { found: false, message: '当前工作台尚未引用世界书。', name: '', total: 0, ...readToolPage('') }
        record = await worldBooks.boundCard(chat.cardPath, await readChatCard(chat))
        if (record && !record.mergedSources) record = await worldBooks.get(record.source)
        if (record === null) return { found: false, message: '当前人物卡没有世界书。', name: '', total: 0, ...readToolPage('') }
      }
      const allEntries = Array.isArray(record.view.entries) ? record.view.entries : []
      const query = str(args.query).trim().toLowerCase()
      const ref = str(args.ref).trim()
      const filtered = allEntries.filter(function (entry) {
        if (ref !== '') return str(entry.ref) === ref
        if (query === '') return true
        return JSON.stringify(entry).toLowerCase().includes(query)
      })
      const offset = Math.max(1, Number(args.offset) || 1)
      const limit = Math.min(10, Math.max(1, Number(args.limit) || 3))
      const entries = filtered.slice(offset - 1, offset - 1 + limit).map(function (entry) { return { ref: str(entry.ref), entry } })
      const version = record.revision ? {revision:record.revision} : {}
      if (entries.length === 0) return { ...version, found: false, message: '没有找到符合条件的世界书条目。', name: str(record.view.displayName).slice(0, 200), total: allEntries.length, ...readToolPage('') }
      const text = entries.map(item => '[' + item.ref + ']\n' + JSON.stringify(item.entry, null, 2)).join('\n\n')
      return { ...version, found: true, message: '', name: str(record.view.displayName).slice(0, 200), total: allEntries.length, ...readToolPage(text, { offset: args.charOffset, limit: args.charLimit }) }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_update_worldbook',
    description: '仅在用户明确确认后，对世界书提交条目级最小修改。支持独立世界书和人物卡内置世界书；省略 path 时修改当前人物卡绑定的世界书。不要重写整本世界书。',
    parameters: {
      path: { type: 'string', description: '可选的世界书路径；省略时使用当前人物卡，或填写 worldbooks/...、cards/...' },
      revision: { type:'string', description:'读取目标世界书时返回的版本；请原样带回，防止覆盖其他修改' },
      name: { type: 'string', description: '可选的新世界书名称' },
      description: { type: 'string', description: '可选的新世界书说明' },
      operations: {
        type: 'array', required: true,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['update', 'add', 'delete'] },
            ref: { type: 'string' },
            patch: { type: 'object', additionalProperties: true, description: 'update 的字段，与 entry 使用相同字段名' },
            entry: { type: 'object', additionalProperties: true, description: 'add 的新条目字段：comment 标题、content 正文、primaryKeys 关键词数组、secondaryKeys、enabled、constant、order 等；不使用 keys/key' }
          }
        }
      }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          name: { type: 'string', required: true },
          entryCount: { type: 'integer', required: true },
          saved: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) { return [{ type: 'text', text: '世界书《' + value.name + '》已修改并生效 · ' + value.entryCount + ' 条' }] }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('世界书只能在卡片工作台中修改')
      const requestedPath = str(args.path).trim()
      if (requestedPath === '' && str(chat.cardPath) === '') throw new Error('当前工作台尚未绑定人物卡，无法修改世界书')
      const normalized = requestedPath === '' ? normalizeResourcePath(chat.cardPath, 'card') : normalizeResourcePath(requestedPath)
      const kind = resourceKind(normalized)
      if (kind !== 'worldbook' && kind !== 'card') throw new Error('世界书引用路径类型不正确')
      let source = kind === 'card' ? { kind: 'card', cardPath: normalized } : { kind: 'standalone', path: normalized }
      if (requestedPath === '') {
        const binding = await worldBooks.binding(normalized)
        if (binding.kind === 'multiple') throw Error('当前人物卡绑定了多本世界书，请指定要修改的来源路径')
        if (binding.source) source = binding.source
      }
      assertWorldBookPatchFields(args.operations)
      const request = { operations: args.operations }
      if (Object.prototype.hasOwnProperty.call(args, 'name')) request.name = args.name
      if (Object.prototype.hasOwnProperty.call(args, 'description')) request.description = args.description
      const result = await worldBooks.update(source, request, args.revision)
      return { path: result.source.cardPath || result.source.path, name: str(result.view.displayName), entryCount: Number(result.view.entryCount) || 0, saved: true }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_read_preset',
    description: '按 JSON Pointer 分段读取预设的原始工作 JSON。目标预设只用于编辑，不会应用到当前 Agent。',
    parameters: {
      path: { type: 'string', required: true, description: 'presets/... 相对路径' },
      pointer: { type: 'string', description: 'JSON Pointer，例如 /prompts/0；省略时读取根节点' },
      offset: { type: 'integer', description: '可选的 1 起始字符位置' },
      limit: { type: 'integer', description: '本次最多读取字符数，默认 6000，最大 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true }, pointer: { type: 'string', required: true }, text: { type: 'string', required: true },
          totalChars: { type: 'integer', required: true }, from: { type: 'integer', required: true }, to: { type: 'integer', required: true }, done: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) { return [{ type: 'text', text: '预设 ' + value.path + ' · ' + (value.pointer || '/') + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字\n\n' + value.text }] }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('预设只能在卡片工作台中读取')
      const normalized = normalizeResourcePath(args.path, 'preset')
      return await presetEditor.read(normalized, args)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_update_preset',
    description: '仅在用户明确确认后，按 JSON Pointer 修改预设的最小路径并重新校验。不会应用或运行目标预设。',
    parameters: {
      path: { type: 'string', required: true, description: 'presets/... 相对路径' },
      operations: {
        type: 'array', required: true,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['set', 'delete'] },
            path: { type: 'string', required: true, description: 'JSON Pointer，例如 /prompts/0/content' },
            value: { type: 'json', description: 'set 操作的新值；delete 时省略' }
          }
        }
      }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true }, changed: { type: 'array', required: true, items: { type: 'string' } },
          valid: { type: 'boolean', required: true }, recognized: { type: 'boolean', required: true }, promptCount: { type: 'integer', required: true },
          regexCount: { type: 'integer', required: true }, warning: { type: 'string', required: true }
        }
      },
      render: function (_args, value) { return [{ type: 'text', text: '预设已修改并通过 JSON 校验；变更 ' + value.changed.length + ' 个路径。目标预设仍未应用。' + (value.warning ? '\n诊断：' + value.warning : '') }] }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('预设只能在卡片工作台中修改')
      const normalized = normalizeResourcePath(args.path, 'preset')
      return await presetEditor.update(normalized, args.operations)
    }
  }))
}
