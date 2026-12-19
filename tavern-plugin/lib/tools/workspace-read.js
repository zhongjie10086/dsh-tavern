import { validateCardFile } from '../domain/card-validation.js'
import { READABLE_CARD_FIELDS, readCardField, searchCardRaw } from '../domain/card-reading.js'
import { normalizeResourcePath } from '../domain/file-resources.js'
import { readPlayChatDebugTurn } from '../domain/play-chat-debug.js'
import { preserveRuntimeSource, projectAgentContent, projectRuntimeReply } from '../domain/runtime-content-projection.js'

export function registerWorkspaceReadTools({
  tools, defineTool, chatForSession, str, fileResources, readCard, readChatCard, cardPreparation,
  readCardWorkspace, readChat, readCardExtensions, displayDiagnostics, sessionDebugEvidence,
  modelRequestLog, readScript, scriptContinuity
}) {
  tools.register(defineTool({
    name: 'tavern_validate_card',
    description: '只读校验人物卡 JSON、字段类型和 MVU 扩展结构。写入后必须调用，始终读取磁盘文件。不会执行脚本、自动修复或覆盖文件。',
    parameters: { path: { type: 'string', description: '可选的 cards/... 相对路径；省略时检查当前已保存人物卡' } },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          valid: { type: 'boolean', required: true },
          errors: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', required: true }, message: { type: 'string', required: true } } } },
          warnings: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', required: true }, message: { type: 'string', required: true } } } }
        }
      },
      render: function (_args, value) { return [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const chat = await chatForSession(exec.agent.session.id)
      if (!chat || chat.mode !== 'card') throw new Error('人物卡校验只能在卡片工作台使用')
      const requested = str(args.path).trim()
      const cardPath = requested || str(chat.cardPath)
      const normalized = cardPath ? normalizeResourcePath(cardPath, 'card') : ''
      return await validateCardFile({ path: normalized, readText: fileResources.readText })
    }
  }))

  tools.register(defineTool({
    name: 'tavern_read_card',
    description: '在卡片工作台中按字段、分段读取当前人物卡或尚未创建的新卡设定。默认上下文只有字段目录，先按任务选择字段，不要一次读取全部字段。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡相对路径；省略时读取当前人物卡或尚未创建的新卡设定' },
      field: { type: 'string', required: true, enum: READABLE_CARD_FIELDS, description: '要读取的人物卡字段' },
      offset: { type: 'integer', description: '可选的 1 起始字符位置，默认 1' },
      limit: { type: 'integer', description: '本次最多读取字符数，默认 6000，最大 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          field: { type: 'string', required: true },
          text: { type: 'string', required: true },
          totalChars: { type: 'integer', required: true },
          from: { type: 'integer', required: true },
          to: { type: 'integer', required: true },
          done: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) {
        if (value.totalChars === 0) return [{ type: 'text', text: '人物卡字段 ' + value.field + ' 为空。' }]
        return [{ type: 'text', text: '人物卡字段 ' + value.field + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字\n\n' + value.text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined) throw new Error('尚未选择人物卡。')
      if ((chat.mode || 'story') !== 'card') throw new Error('人物卡字段只能在卡片工作台中读取')
      const resourcePath = str(args.path).trim()
      const card = resourcePath !== ''
        ? await readCard(resourcePath)
        : (str(chat.cardPath) === '' ? ((chat.workspace && chat.workspace.draft) || {}) : await readChatCard(chat))
      if (card === undefined) throw new Error('人物卡资源不存在: ' + resourcePath)
      return readCardField(card, args)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_search_card',
    description: '在整张人物卡里定位文字：一次搜遍标准字段、开场、内置世界书条目（标题、关键词、正文）、正则和脚本，返回 JSON Pointer、所属条目与上下文片段。要改的内容不确定在哪、或要改多处时先用它定位，再按位置读取或修改：内置世界书条目用 tavern_update_worldbook（entry:N），标准字段用 tavern_update_card 的 fields，其他用 rawOperations。不搜索绑定的独立世界书。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡相对路径；省略时搜索当前人物卡' },
      query: { type: 'string', required: true, description: '要找的文字；默认按字面匹配，不区分大小写' },
      regex: { type: 'boolean', description: '为 true 时把 query 当作 JavaScript 正则' },
      limit: { type: 'integer', description: '最多返回的命中位置数，默认 30，最大 100' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          query: { type: 'string', required: true },
          total: { type: 'integer', required: true },
          occurrences: { type: 'integer', required: true },
          truncated: { type: 'boolean', required: true },
          hits: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
            pointer: { type: 'string', required: true }, label: { type: 'string', required: true }, count: { type: 'integer', required: true },
            chars: { type: 'integer', required: true }, snippets: { type: 'array', required: true, items: { type: 'string' } }
          } } }
        }
      },
      render: function (_args, value) {
        if (value.total === 0) return [{ type: 'text', text: '人物卡中没有找到「' + value.query + '」。' }]
        const lines = ['「' + value.query + '」共 ' + value.occurrences + ' 处，分布在 ' + value.total + ' 个位置' + (value.truncated ? '，仅列出前 ' + value.hits.length + ' 个' : '') + '：']
        for (const hit of value.hits) {
          lines.push('', hit.pointer + (hit.label ? ' · ' + hit.label : '') + ' · ' + hit.count + ' 处 / 全文 ' + hit.chars + ' 字')
          for (const snippet of hit.snippets) lines.push('  ' + snippet.replace(/\n/g, '⏎'))
        }
        return [{ type: 'text', text: lines.join('\n') }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('人物卡搜索只能在卡片工作台中使用')
      const resourcePath = str(args.path).trim() || str(chat.cardPath)
      if (resourcePath === '') throw new Error('空白工作台还没有正式人物卡')
      const text = await fileResources.readText(normalizeResourcePath(resourcePath, 'card'))
      if (text === undefined) throw new Error('人物卡资源不存在: ' + resourcePath)
      return searchCardRaw(cardPreparation.present({card:JSON.parse(text),as:'raw'}), args)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_read_card_raw',
    description: '在卡片工作台中按 JSON Pointer 分段读取完整工作 raw。只在标准字段工具无法覆盖正则、脚本、MVU 或未知扩展时使用；pointer 为空可查看根结构。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡相对路径；省略时读取当前人物卡' },
      pointer: { type: 'string', description: 'JSON Pointer，例如 /data/extensions/regex_scripts；V1 卡可使用 /extensions。省略时读取根节点' },
      offset: { type: 'integer', description: '可选的 1 起始字符位置，默认 1' },
      limit: { type: 'integer', description: '本次最多读取字符数，默认 6000，最大 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          pointer: { type: 'string', required: true },
          text: { type: 'string', required: true },
          totalChars: { type: 'integer', required: true },
          from: { type: 'integer', required: true },
          to: { type: 'integer', required: true },
          done: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) {
        return [{ type: 'text', text: '人物卡 raw ' + (value.pointer || '/') + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字\n\n' + value.text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('人物卡 raw 只能在卡片工作台中读取')
      const resourcePath = str(args.path).trim() || str(chat.cardPath)
      if (resourcePath === '') throw new Error('空白工作台还没有正式人物卡 raw')
      const workspace = await readCardWorkspace(resourcePath)
      if (workspace === undefined) throw new Error('人物卡资源不存在: ' + resourcePath)
      return cardPreparation.present({ card: workspace, as: 'raw-section', pointer: args.pointer, offset: args.offset, limit: args.limit })
    }
  }))

  tools.register(defineTool({
    name: 'tavern_read_play_chat',
    description: '在卡片工作台中渐进读取已挂载的游玩诊断。默认从最新一轮的小型 overview 开始；需要时可列出轮次、读取任意轮次或整场对话，并按层、分页获取文本、状态、日志、真实模型请求、正则诊断和 iframe 证据。',
    parameters: {
      ref: { type: 'string', description: '已挂载游玩记录引用，例如 play-chat:chat-xxx；只有一个引用时可省略' },
      turn: { type: 'integer', description: '要读取的游玩轮次；省略时使用最新一轮' },
      layer: { type: 'string', enum: ['overview', 'turns', 'conversation', 'input', 'source', 'session', 'display', 'saved-display', 'diagnostics', 'tavern', 'foreground', 'background', 'request', 'iframe'], description: '读取层：小型概览、轮次目录、整场对话、本轮玩家输入、模型原文、Session 文本、当前实时展示、保存时展示快照、当前正则诊断、Tavern 状态、前台 Agent、后台 Agent、真实模型请求或 iframe 运行证据；默认 overview' },
      offset: { type: 'integer', description: '可选的 1 起始字符位置，默认 1' },
      limit: { type: 'integer', description: '本次最多读取字符数，默认 6000，最大 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          ref: { type: 'string', required: true },
          chatId: { type: 'string', required: true },
          turn: { type: 'integer', required: true },
          layer: { type: 'string', required: true },
          text: { type: 'string', required: true },
          totalChars: { type: 'integer', required: true },
          from: { type: 'integer', required: true },
          to: { type: 'integer', required: true },
          done: { type: 'boolean', required: true },
          cardSnapshotVersion: { type: 'integer', required: true },
          cardSnapshotDigest: { type: 'string', required: true }
        }
      },
      render: function (_args, value) {
        return [{ type: 'text', text: '游玩记录第 ' + value.turn + ' 轮 · ' + value.layer + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字 · 人物卡快照 v' + value.cardSnapshotVersion + ' (' + (value.cardSnapshotDigest || '无摘要') + ')\n\n' + value.text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const editorChat = await chatForSession(sessionId)
      if (editorChat === undefined || (editorChat.mode || 'story') !== 'card') throw new Error('游玩记录只能在卡片工作台中读取')
      const references = Array.isArray(editorChat.workspace && editorChat.workspace.mountedResources)
        ? editorChat.workspace.mountedResources.filter(function (item) { return item && item.kind === 'play-chat' })
        : []
      const requestedRef = str(args.ref).trim()
      const reference = requestedRef === ''
        ? (references.length === 1 ? references[0] : null)
        : references.find(function (item) { return item.path === requestedRef })
      if (reference === null || reference === undefined) throw new Error(references.length > 1 ? '请指定要读取的游玩记录 ref' : '当前卡片工作台没有挂载游玩记录')
      const sourceChat = await readChat(reference.chatId)
      if (sourceChat === undefined) throw new Error('游玩记录已不存在')
      let projector = null
      if (str(args.layer) === 'diagnostics' || str(args.layer) === 'display') {
        const extensions = await readCardExtensions(editorChat.cardPath)
        projector = function (message) {
          return projectRuntimeReply(str(message.sourceText) || str(message.text), {
            charName: sourceChat.cardName,
            macroState: sourceChat.macroState,
            projectionText: Object.prototype.hasOwnProperty.call(message, 'projectionText') ? str(message.projectionText) : (str(message.sourceText) || str(message.text)),
            regexScripts: Array.isArray(extensions && extensions.regexScripts) ? extensions.regexScripts : [],
            placement: 2,
            isEdit: false,
            depth: 0
          })
        }
      }
      const foregroundId = str(sourceChat.sessionId)
      const backgroundId = str(sourceChat.timeline && sourceChat.timeline.participants && sourceChat.timeline.participants.background && sourceChat.timeline.participants.background.sessionId) || str(sourceChat.candidateAgent && sourceChat.candidateAgent.sessionId)
      return readPlayChatDebugTurn(editorChat, sourceChat, reference, args, projector, {
        displayRuntime: message=>displayDiagnostics.read(sourceChat,message),
        foreground: sessionDebugEvidence(foregroundId),
        background: sessionDebugEvidence(backgroundId),
        requests: await modelRequestLog.evidence(sourceChat.id, args.turn || reference.turn)
      })
    }
  }))

  const scriptOutput = {
    type: 'object', additionalProperties: false,
    properties: {
      found: { type: 'boolean', required: true },
      message: { type: 'string', required: true },
      title: { type: 'string', required: true },
      totalChunks: { type: 'integer', required: true },
      from: { type: 'integer', required: true },
      to: { type: 'integer', required: true },
      cursor: { type: 'integer', required: true },
      chunks: {
        type: 'array', required: true,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', required: true },
            number: { type: 'integer', required: true },
            text: { type: 'string', required: true }
          }
        }
      }
    }
  }
  tools.register(defineTool({
    name: 'tavern_read_script',
    description: '按需读取已绑定剧本。剧本游玩中优先读取当前游标附近；卡片设定中可检索整本剧本。',
    parameters: {
      path: { type: 'string', description: '卡片工作台中可指定剧本相对路径；游玩模式省略并读取当前人物卡绑定剧本' },
      query: { type: 'string', description: '可选关键词；剧本游玩只检索当前游标前后 10 块' },
      offset: { type: 'integer', description: '可选的 1 起始块号' },
      limit: { type: 'integer', description: '连续读取块数；游玩最多 21，卡片设定最多 6' }
    },
    output: {
      schema: scriptOutput,
      render: function (_args, value) {
        if (!value.found) return [{ type: 'text', text: value.message }]
        const body = value.chunks.map(function (chunk) { return '[' + chunk.id + ' · 第 ' + chunk.number + ' 块]\n' + chunk.text }).join('\n\n')
        return [{ type: 'text', text: '剧本《' + value.title + '》第 ' + value.from + '~' + value.to + ' 块 / 共 ' + value.totalChunks + ' 块\n\n' + body }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined) return { found: false, message: '尚未选择人物卡。', title: '', totalChunks: 0, from: 0, to: 0, cursor: 0, chunks: [] }
      const mode = chat.mode || 'story'
      if (mode !== 'script' && mode !== 'card') throw new Error('当前模式不能读取剧本')
      const requestedPath = str(args.path).trim()
      const resourcePath = mode === 'card' && requestedPath !== '' ? requestedPath : str(chat.cardPath)
      if (resourcePath === '') return { found: false, message: '当前工作台尚未指定人物卡或剧本。', title: '', totalChunks: 0, from: 0, to: 0, cursor: 0, chunks: [] }
      const script = await readScript(resourcePath)
      if (script === undefined || !Array.isArray(script.chunks) || script.chunks.length === 0) return { found: false, message: '当前人物卡没有绑定剧本。', title: '', totalChunks: 0, from: 0, to: 0, cursor: 0, chunks: [] }
      const windowResult = scriptContinuity.inspect({
        script,
        state: chat.scriptState,
        request: { kind: mode === 'script' ? 'play' : 'read', query: args.query, offset: args.offset, limit: args.limit }
      })
      if (windowResult.notFound === true || windowResult.chunks.length === 0) {
        return {
          found: false,
          message: windowResult.notFound === true ? '没有找到包含该关键词的剧本分块。' : '剧本分块为空。',
          title: str(windowResult.title), totalChunks: Number(windowResult.total) || 0,
          from: 0, to: 0, cursor: Number(windowResult.cursor) || 0, chunks: []
        }
      }
          return {
            found: true, message: '', title: str(windowResult.title), totalChunks: Number(windowResult.total) || 0,
            from: Number(windowResult.from) || 0, to: Number(windowResult.to) || 0, cursor: Number(windowResult.cursor) || 0,
            chunks: windowResult.chunks.map(function (chunk) {
              const project = mode === 'card' ? preserveRuntimeSource : projectAgentContent
              const projected = project(chunk.text, { charName: str(chat.cardName), macroState: chat.macroState })
              return { id: str(chunk.id), number: Number(chunk.order) + 1, text: projected.agentText }
            })
          }
    }
  }))
}
