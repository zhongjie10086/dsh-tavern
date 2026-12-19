import { generateHelperRaw } from '../domain/helper-generation.js'
import { prepareSessionOpening } from '../domain/session-opening.js'
import { projectTavernHelperContext } from '../domain/tavern-helper-context.js'

export function createOpeningRpc({
  chatForSessionReadonly, cocktailCatalog, listCards, str, backgroundAgentRunner, sessionStore,
  agentRegistry, chatForSession, modelRequestLog, cardOrganization, fileResources,
  applicationUpdater, readChatCard, openingPreparation, capacityLimits, callModel,
  getCardOpenings, runtimePresets, presentUserPreferenceProfile, userPreferenceProfile,
  groupOfMode, sessionActivity, playCardSnapshots, updateChat
}) {
  return {
    async tavernFrontendCharacterCatalog(args, method, framePermission) {
      if (!framePermission || args.scriptId === '__dsh_message__') throw Error('需要当前扩展身份')
      const chat = await chatForSessionReadonly(args.sessionId)
      if (!chat) throw Error('当前会话不存在')
      return cocktailCatalog.request({scriptId:args.scriptId, cardPath:chat.cardPath, operation:args.operation, syncNative:args.syncNative})
    },
    async listCards() { return { cards: await listCards() } },
    async getLatestRequestContext(args) {
      const sessionId = str(args?.sessionId)
      const background = backgroundAgentRunner.requestContext(sessionId)
      const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
      const ownerId = background?.parentSessionId || session?.header?.parentSession || sessionId
      const chat = await chatForSession(ownerId)
      return { record: await modelRequestLog.latestForSession(sessionId, chat?.id) }
    },
    async getCardOrganization() { return {groups:(await cardOrganization.read()).groups} },
    async organizeCards(args) {
      return {groups:(await cardOrganization.update(args || {}, await fileResources.list('card'))).groups}
    },
    async getUpdateStatus() { return { status: await applicationUpdater.status() } },
    async checkUpdate() { return { status: await applicationUpdater.check() } },
    async startUpdate() { return { status: await applicationUpdater.start() } },
    async prepareSessionOpening(args) {
      const chat = await chatForSession(args && args.sessionId)
      if (!chat) throw new Error('找不到原对话')
      return await prepareSessionOpening({ chat, card: await readChatCard(chat), swipeId: args.swipeId, message: args.message, preparation: openingPreparation })
    },
    async generateTavernHelperRaw(args) {
      const chat = await chatForSession(args && args.sessionId)
      if (!chat) throw new Error('找不到当前游戏')
      return { text: await generateHelperRaw(args.config, { promptLimits:capacityLimits.prompts,callModel, sessionId: chat.sessionId,
        history: projectTavernHelperContext(chat).messages.map(message => ({ role: message.role, text: message.message })) }) }
    },
    async callOpeningRuntime(args) {
      return await openingPreparation.callRuntime(args && args.id, args && args.method, args && args.args, args && args.openingId)
    },
    async saveOpeningSelection(args) { return openingPreparation.select(args && args.id, args && args.openingId) },
    async createOpeningPreparation(args) { return await openingPreparation.create(args && args.path) },
    async releaseOpeningPreparation(args) { return openingPreparation.release(args && args.id) },
    async getOpeningPreparation(args) { return openingPreparation.get(args && args.id) },
    async replaceOpeningWorldbook(args) {
      return await openingPreparation.replaceWorldbook(args && args.id, args && args.entries, args && args.expectedEntries)
    },
    async getCardOpenings(args) {
      return await getCardOpenings(args && args.path, args && args.userName, args && args.requestMode, args?.openingDataVersion)
    },
    async preparePlayStart() {
      await runtimePresets.prepareFullSnapshot()
      return { prepared: true }
    },
    async getUserPreferenceProfile(args) {
      const chat = await chatForSession(args && args.sessionId)
      return {
        userProfile: presentUserPreferenceProfile(await userPreferenceProfile.read()),
        currentConversation: chat && groupOfMode(chat.mode) === 'play' ? {
          enabled: chat.userProfileEnabled === true,
          snapshot: chat.userProfileContextSnapshot || '',
          profileId: chat.userProfileId || 'default',
          revision: Math.max(0, Number(chat.userProfileRevision) || 0)
        } : null
      }
    },
    async manageUserPreferenceProfile(args) {
      return { userProfile: presentUserPreferenceProfile(await userPreferenceProfile.manage(args)) }
    },
    async updateUserPreferenceProfile(args) {
      return { userProfile: presentUserPreferenceProfile(await userPreferenceProfile.updateConfirmed(args)) }
    },
    async setConversationUserProfileEnabled(args) {
      const sessionId = str(args?.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      if (typeof args.enabled !== 'boolean') throw new Error('画像开关必须为布尔值')
      if ((await sessionActivity(sessionId))?.busy || agentRegistry.get(sessionId)?.phase?.kind === 'running') throw new Error('请等待当前生成和后台任务完成后再切换画像')
      const patch = await playCardSnapshots.preferenceReplacement(chat, args.enabled, args.profileId)
      const saved = Object.keys(patch).length ? await updateChat(chat.id, current => {
        if (current._storageRevision !== chat._storageRevision || Number(current.cardContextRevision || 0) !== Number(chat.cardContextRevision || 0) || current.cardContextSnapshot !== chat.cardContextSnapshot || current.userProfileEnabled !== chat.userProfileEnabled) throw new Error('当前游戏配置已变化，请刷新后重试')
        return Object.assign(current, patch)
      }, { source: 'user-profile.toggle-conversation' }) : chat
      return { userProfile: presentUserPreferenceProfile(await userPreferenceProfile.read()), currentConversation: {
        enabled: saved.userProfileEnabled === true, snapshot: saved.userProfileContextSnapshot || '', profileId: saved.userProfileId || 'default', revision: Math.max(0, Number(saved.userProfileRevision) || 0)
      } }
    },
    async setUserPreferenceProfileDefaultEnabled(args) {
      return { userProfile: presentUserPreferenceProfile(await userPreferenceProfile.setDefaultEnabled(args && args.enabled === true, args?.profileId)) }
    }
  }
}
