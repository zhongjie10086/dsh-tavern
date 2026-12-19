export function registerCardWriteTools({
  tools, defineTool, turnOrchestrator, activeTurnOf, chatForSession, replaceCardText,
  restoreCurrentCard
}) {
  tools.register(defineTool({
    name: 'tavern_update_card',
    description: '仅当用户明确要求或确认修改时，立即保存最小的人物卡变更；保存后调用 tavern_validate_card 检查实际文件。空白工作台会直接创建并绑定正式人物卡文件，必须同时具备角色名和玩家身份。只讨论时不要调用。',
    parameters: {
      fields: {
        type: 'object', additionalProperties: false,
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          personality: { type: 'string' },
          scenario: { type: 'string' },
          first_mes: { type: 'string' },
          mes_example: { type: 'string' },
          system_prompt: { type: 'string' },
          post_history_instructions: { type: 'string' },
          creator_notes: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          alternate_greetings: { type: 'array', items: { type: 'string' } },
          player: { type: 'string', description: '新建人物卡时用于约束 {{user}} 视角的玩家身份' }
        }
      },
      rawOperations: {
        type: 'array',
        description: '仅用于标准字段和专用资源工具无法覆盖的扩展字段；不能修改世界书。按 JSON Pointer 对完整工作 raw 做最小 set/delete 修改',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['set', 'delete'] },
            path: { type: 'string', required: true, description: 'JSON Pointer，例如 /data/extensions/regex_scripts/0/disabled' },
            value: { type: 'json', description: 'set 操作的新值；delete 时省略' }
          }
        }
      }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          saved: { type: 'boolean', required: true },
          mode: { type: 'string', required: true, enum: ['card'] },
          changed: { type: 'boolean', required: true },
          createsCard: { type: 'boolean', required: true },
          changedFields: { type: 'array', required: true, items: { type: 'string' } }
        }
      },
      render: function (_args, value) {
        const detail = value.changedFields.length > 0 ? '：' + value.changedFields.join('、') : ''
        if (value.createsCard) return [{ type: 'text', text: '已创建并绑定正式人物卡' + detail }]
        if (!value.changed) return [{ type: 'text', text: '提交内容与当前设定相同，无需改动' }]
        return [{ type: 'text', text: '已保存人物卡变更' + detail }]
      }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      return await turnOrchestrator.saveChanges({
        sessionId,
        turn: activeTurnOf(exec),
        fields: args.fields,
        rawOperations: args.rawOperations
      })
    }
  }))

  tools.register(defineTool({
    name: 'tavern_replace_card_text',
    description: '仅当用户明确要求修改时，在整张人物卡里批量替换文字并立即保存：标准字段、开场、内置世界书条目（标题、关键词、正文）、正则和脚本一次改完，保存后自动校验。结果列出每个位置替换了几处、全卡剩余几处，以此为准，无需再搜索或用脚本复核。只想改部分位置时用 pointers 限定（可填 tavern_search_card 返回的 pointer 或其上级，如 /data/character_book/entries/8）；填 expectedCount 时实际处数不符则不改；任一范围或格式错误均零写入。path 必须为当前工作台绑定的卡。不处理绑定的独立世界书。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡路径；省略时修改当前人物卡' },
      find: { type: 'string', required: true, description: '要替换的文字；默认按字面匹配，不区分大小写' },
      replace: { type: 'string', required: true, description: '替换成的文字；regex 为 true 时可用 $1 等引用分组' },
      regex: { type: 'boolean', description: '为 true 时把 find 当作 JavaScript 正则' },
      pointers: { type: 'array', items: { type: 'string' }, description: '可选，只替换这些 JSON Pointer 位置及其下级' },
      expectedCount: { type: 'integer', description: '可选，预期替换的总处数；不符时不保存并返回实际分布' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          saved: { type: 'boolean', required: true },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
          path: { type: 'string', required: true },
          replaced: { type: 'integer', required: true },
          remaining: { type: 'integer', required: true },
          locations: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
            pointer: { type: 'string', required: true }, label: { type: 'string', required: true }, count: { type: 'integer', required: true } } } },
          validation: { type: 'json' }
        }
      },
      render: function (_args, value) {
        const lines = ['已在 ' + value.path + ' 替换 ' + value.replaced + ' 处，全卡剩余 ' + value.remaining + ' 处：']
        for (const item of value.locations) lines.push('- ' + item.pointer + (item.label ? ' · ' + item.label : '') + ' · ' + item.count + ' 处')
        if (value.validation) lines.push(JSON.stringify(value.validation))
        lines.push(...value.warnings)
        return [{ type: 'text', text: lines.join('\n') }]
      }
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id || ''
      const chat = await chatForSession(sessionId)
      return replaceCardText(chat, args, { beforeCommit: async () => {
        const current = await chatForSession(sessionId)
        if (!current || current.mode !== 'card' || current.cardPath !== chat.cardPath) throw Error('工作台绑定已变化，未保存')
      } })
    }
  }))

  tools.register(defineTool({
    name: 'tavern_restore_card',
    description: '灾难恢复工具：仅当用户明确要求将当前正式人物卡从 originals 原版整体恢复、已获知会覆盖全部工作版修改，并再次明确确认后使用。普通编辑、撤销、不确定或空白工作台严禁调用。恢复前会自动备份当前工作版。',
    parameters: {
      approvalToken: {
        type: 'string',
        required: true,
        description: '宿主确认界面针对当前会话和人物卡版本签发的一次性凭据；不得自行编造'
      },
      expectedDigest: {type:'string',required:true,description:'用户确认时的人物卡内容摘要'}
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          name: { type: 'string', required: true },
          originalPath: { type: 'string', required: true },
          backupPath: { type: 'string', required: true }
        }
      },
      render: function (_args, value) {
        return [{ type: 'text', text: '人物卡《' + value.name + '》已从原版恢复并立即生效。恢复前工作版已备份到 ' + value.backupPath }]
      }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const turn = activeTurnOf(exec)
      return await restoreCurrentCard(sessionId,args.approvalToken,args.expectedDigest,async () => {
        if (turn > 0) await turnOrchestrator.discard({sessionId,turn})
      })
    }
  }))
}
