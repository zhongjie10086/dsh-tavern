export function registerPlayerTools({ tools, defineTool, chatForSession, userPreferenceProfile, tavernSkills }) {
  tools.register(defineTool({
    name: 'tavern_user_profile_read',
    description: '读取 Profile 中独立保存的用户画像草案和已确认版本。建立、复查或修改用户画像时先调用；草案不等于已确认偏好。',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        profileName: { type: 'string', required: true },
        hasDraft: { type: 'boolean', required: true },
        hasConfirmed: { type: 'boolean', required: true },
        draftRevision: { type: 'integer', required: true },
        confirmedRevision: { type: 'integer', required: true },
        draftJson: { type: 'string', required: true },
        confirmedJson: { type: 'string', required: true }
      } },
      render: function (_args, value) {
        if (!value.hasDraft && !value.hasConfirmed) return [{ type: 'text', text: '画像“' + value.profileName + '”尚未建立。' }]
        return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(_args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('用户画像只能在卡片工作台中管理')
      const value = await userPreferenceProfile.read(chat.userProfileManagementId || chat.userProfileId || 'default')
      return {
        profileName: value.name,
        hasDraft: value.hasDraft,
        hasConfirmed: value.hasConfirmed,
        draftRevision: value.hasDraft ? Number(value.draft.revision) || 0 : 0,
        confirmedRevision: value.hasConfirmed ? Number(value.confirmed.profileRevision) || 0 : 0,
        draftJson: value.hasDraft ? JSON.stringify(value.draft, null, 2) : '',
        confirmedJson: value.hasConfirmed ? JSON.stringify(value.confirmed, null, 2) : ''
      }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_user_profile_save_draft',
    description: '保存用户画像草案。只记录问卷原始回答、Agent 分析和拟注入摘要；不会覆盖已确认画像，也不会自动注入游玩。保存后必须向用户展示草案并等待确认。',
    parameters: {
      rawAnswers: {
        type: 'array', required: true,
        items: { type: 'object', additionalProperties: false, properties: {
          question: { type: 'string', required: true },
          answer: { type: 'string', required: true }
        } }
      },
      dimensions: {
        type: 'array', required: true,
        items: { type: 'object', additionalProperties: false, properties: {
          id: { type: 'string', required: true },
          label: { type: 'string', required: true },
          conclusion: { type: 'string', required: true },
          confidence: { type: 'string', required: true, enum: ['confirmed', 'likely', 'uncertain'] },
          evidence: { type: 'string', required: true }
        } }
      },
      summary: { type: 'string', required: true, description: '供用户核对的完整画像草案' },
      injectionText: { type: 'string', required: true, description: '最多约 3000 字的最小充分游玩偏好摘要；不能包含本轮人物卡专属要求' },
      uncertainties: { type: 'array', required: true, items: { type: 'string' } }
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        draftRevision: { type: 'integer', required: true },
        hasConfirmed: { type: 'boolean', required: true }
      } },
      render: function (_args, value) {
        return [{ type: 'text', text: '用户画像草案 v' + value.draftRevision + ' 已保存，尚未确认、不会注入游玩。请先向用户展示并等待明确确认。' }]
      }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('用户画像只能在卡片工作台中管理')
      const value = await userPreferenceProfile.saveDraft({ ...args, profileId: chat.userProfileManagementId || chat.userProfileId || 'default' })
      return { draftRevision: Number(value.draft.revision) || 0, hasConfirmed: value.hasConfirmed }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_user_profile_confirm',
    description: '把刚刚向用户完整展示且由用户明确同意的画像草案保存为确认版。不得把沉默、继续回答、模糊认可或 Agent 自己的判断当作确认。',
    parameters: {
      draftRevision: { type: 'integer', required: true, description: '用户刚刚确认的草案 revision' },
      approvalToken: { type: 'string', required: true, description: '宿主确认界面在用户同意后签发的一次性凭据；不得自行编造' }
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        confirmedRevision: { type: 'integer', required: true }
      } },
      render: function (_args, value) {
        return [{ type: 'text', text: '用户画像已确认保存为 Profile 版本 v' + value.confirmedRevision + '。可在用户画像面板为当前游戏或新游戏启用。' }]
      }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('用户画像只能在卡片工作台中管理')
      const value = await userPreferenceProfile.confirm({ ...args, sessionId, profileId: chat.userProfileManagementId || chat.userProfileId || 'default' })
      return { confirmedRevision: Number(value.confirmed.profileRevision) || 0 }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_save_skill',
    description: '仅当用户明确要求创建或修改 Tavern Skill 时，把结构化内容安全保存到用户 Skill 目录。不能覆盖内置 Skill；修改同名用户 Skill 必须明确 overwrite=true。',
    parameters: {
      name: { type: 'string', required: true, description: 'kebab-case Skill 名称' },
      description: { type: 'string', required: true, description: '用于 Skill 自动发现的一句话简介，说明做什么以及何时使用' },
      body: { type: 'string', required: true, description: '不含 YAML frontmatter 的完整 Markdown 指令正文' },
      purpose: { type: 'string', description: 'card 为卡片工具技能；writing 为可在游玩设置中启停的文风技能' },
      modelInvocable: { type: 'boolean', description: '是否允许 Agent 自动发现，默认 true' },
      userInvocable: { type: 'boolean', description: '是否允许用户显式调用，默认 true' },
      overwrite: { type: 'boolean', description: '同名用户 Skill 已存在且用户明确要求修改时设为 true' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          chars: { type: 'integer', required: true },
          overwritten: { type: 'boolean', required: true },
          saved: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) {
        return [{ type: 'text', text: 'Tavern Skill 已' + (value.overwritten ? '更新' : '创建') + '：' + value.name + ' · ' + value.chars + ' 字；已进入 Skill 目录，不会自动执行。' }]
      }
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('Tavern Skill 只能在卡片工作台中创建或修改')
      const saved = await tavernSkills.write(args)
      return { name: saved.name, chars: saved.chars, overwritten: saved.overwritten, saved: true }
    }
  }))
}
