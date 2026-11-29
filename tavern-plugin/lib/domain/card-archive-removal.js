export async function assertArchiveScriptRemovable(scriptPath,{readIndex,readChat}) {
    for (const row of (await readIndex()).chats || []) {
        const chat=await readChat(typeof row==='string' ? row : row.id)
        if (!chat) throw Error('有聊天记录暂时无法核对，请先修复后再撤销')
        if (chat.workspace?.sourcePaths?.includes(scriptPath) || chat.workspace?.mountedResources?.some(item=>item?.path===scriptPath))
            throw Error('本卡剧本已被工作台使用')
    }
}

/** An import can be reversed while all host references still allow removal of its new card. */
export async function assertArchiveCardRemovable(cardPath, { importedScript, files, organization, globalBooks, readIndex, readChat }) {
    const isCardBook = source => source?.cardPath === cardPath
    function hasLegacyBinding(value) {
        if (value === cardPath) return true
        return value && typeof value === 'object' && Object.entries(value).some(([key, item]) => key === cardPath || hasLegacyBinding(item))
    }
    const state = (await organization.read()).cards[cardPath]
    if (state?.starred || state?.group) throw Error('人物卡已有星标或分组，请先取消整理设置')
    const boundScript=await files.scriptForCard(cardPath)
    if (boundScript && boundScript!==importedScript) throw Error('人物卡已有剧本绑定，请先解绑')
    if ((await files.worldBookBindingForCard(cardPath)).kind !== 'default') throw Error('人物卡已有世界书绑定设置，请先还原')
    if ((await globalBooks()).some(isCardBook)) throw Error('人物卡内置世界书已被全局引用')
    for (const path of await files.list('card')) {
        if (path === cardPath) continue
        const binding = await files.worldBookBindingForCard(path)
        if (isCardBook(binding) || binding.sources?.some(isCardBook)) throw Error('其他人物卡正在使用此卡的内置世界书')
    }
    for (const row of (await readIndex()).chats || []) {
        if (row.cardPath === cardPath) throw Error('此卡已有游玩记录，不能撤销首次导入')
        const chat = await readChat(typeof row === 'string' ? row : row.id)
        if (!chat) throw Error('有聊天记录暂时无法核对，请先修复后再撤销')
        if (chat.cardPath === cardPath || chat.workspace?.sourcePaths?.includes(cardPath)
            || chat.workspace?.mountedResources?.some(item => item?.path === cardPath)) throw Error('此卡已被对话或工作台使用')
        const books = chat.worldbookState
        if (hasLegacyBinding(chat.chatWorldbookBindings) || isCardBook(chat.tavernChatWorldbook?.source)
            || Object.values(books?.books || {}).some(row => isCardBook(row.source))
            || Object.values(books?.bindings || {}).some(rows => rows.some(isCardBook))
            || isCardBook(chat.openingWorldbookSnapshot?.source)
            || chat.openingWorldbookSnapshot?.mergedSources?.some(row => isCardBook(row.source))) throw Error('已有对话引用此卡的内置世界书')
    }
}
