function importedAt(card) {
  const value = Number(card && card.importedAt)
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function orderCardsByNewestImport(cards) {
  return (Array.isArray(cards) ? cards : []).slice().sort(function (left, right) {
    const byImport = importedAt(right) - importedAt(left)
    if (byImport !== 0) return byImport
    const leftName = String(left && (left.name || left.path) || '')
    const rightName = String(right && (right.name || right.path) || '')
    return leftName.localeCompare(rightName, 'zh-CN')
  })
}

export async function readTavernCardCatalog({fileResources, readCardWorkspace, cardPreparation, cardOrganization}) {
  const cardPaths = await fileResources.list('card')
  const scriptBindings = await fileResources.scriptBindingsForCards(cardPaths)
  const cards = await Promise.all(cardPaths.map(async function (cardPath) {
    try {
      const [workspace, hasImage] = await Promise.all([readCardWorkspace(cardPath), fileResources.hasCardImage(cardPath)])
      const card = cardPreparation.project(workspace)
      const scriptPath = scriptBindings[cardPath]
      return {
        path: cardPath,
        name: card.name,
        tags: card.tags || [],
        importedAt: Number(workspace && workspace.meta && workspace.meta.importedAt) || 0,
        hasImage,
        script: scriptPath === undefined ? null : { path: scriptPath, title: scriptPath.split('/').pop() }
      }
    } catch {
      // A broken working file must not hide the remaining library. Keep its
      // identity visible; do not leak parser excerpts or overwrite evidence.
      return {
        path: cardPath, name: cardPath.split('/').pop().replace(/\.[^.]+$/, ''),
        importedAt: 0, hasImage: false, script: null,
        readError: '人物卡无法读取，请检查文件格式或访问权限：' + cardPath
      }
    }
  }))
  return await cardOrganization.project(orderCardsByNewestImport(cards))
}
