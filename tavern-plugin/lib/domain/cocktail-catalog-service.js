import {createHash} from 'node:crypto'

export const cocktailCatalogVersion = '0.1.24'
const keys = ['characters-all', 'version']
const operations = new Set(['probe', 'status', 'warm', 'clear', 'characters', 'version'])

function cacheEntry(value, started, revision) {
  const at = Date.now()
  return {value, at, revision, durationMs:at-started, bytes:Buffer.byteLength(JSON.stringify(value))}
}

// Each installed owner has one profile-owned cache. Only shallow library data is
// persisted. The active character is a session property computed on each reply.
export function createCocktailCatalogService({store, fileResources, cardOrganization, listCards, hostVersion}) {
  const pending = new Map()
  const hits = new Map()
  const revision = async () => JSON.stringify(await Promise.all([fileResources.cardCatalogRevision(), cardOrganization.version()]))

  async function rebuild(before) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const catalog = await listCards()
      const after = await revision()
      if (before === after) return {catalog, revision:after}
      before = after
    }
    throw Error('角色库正在变化，请稍后重试')
  }

  async function execute(file, {cardPath, operation = 'warm', syncNative}) {
    if (!operations.has(operation)) throw Error('鸡尾酒+ 未接入该操作')
    const result = {ok:true, version:cocktailCatalogVersion+' (DSH)'}
    let records = {}
    const counts = {...hits.get(file)}
    if (operation === 'clear') {
      await store.remove(file)
      hits.delete(file)
    } else {
      records = {...await store.readReadonly(file)}
      const started = Date.now()
      const needsCards = records['characters-all'] || operation === 'warm' || operation === 'characters'
      const signature = needsCards ? await revision() : undefined
      let changed = false
      function discard(key) {
        delete records[key]
        delete counts[key]
        changed = true
      }
      if (records['characters-all'] && records['characters-all'].revision !== signature) discard('characters-all')
      if (records.version && records.version.value.pkgVersion !== hostVersion.pkgVersion) discard('version')
      if (operation === 'warm' || operation === 'characters' && !records['characters-all']) {
        const fresh = await rebuild(signature)
        const rows = fresh.catalog.map(card => ({avatar:card.path, name:card.name}))
        records['characters-all'] = cacheEntry(rows, started, fresh.revision)
        counts['characters-all'] = 0
        if (operation === 'warm' && syncNative === true) result.nativeCatalog = fresh.catalog
        changed = true
      } else if (operation === 'characters') {
        counts['characters-all'] = (counts['characters-all'] || 0) + 1
      }
      if (operation === 'warm' || operation === 'version' && !records.version) {
        records.version = cacheEntry(hostVersion, Date.now())
        counts.version = 0
        changed = true
      } else if (operation === 'version') {
        counts.version = (counts.version || 0) + 1
      }
      if (changed) await store.writeJson(file, records)
      if (Object.keys(records).length) hits.set(file, counts)
      if (operation === 'characters' || operation === 'warm') {
        result.cards = records['characters-all'].value.map(row => ({...row, current:row.avatar === cardPath}))
      }
      if (operation === 'version' || operation === 'warm') result.hostVersion = records.version.value
    }
    result.status = keys.map(endpointKey => {
      const item = records[endpointKey]
      const entry = item ? {status:200, bytes:item.bytes, durationMs:item.durationMs, ageMs:Date.now()-item.at, hitCount:counts[endpointKey] || 0} : null
      return {endpointKey, entry}
    })
    return result
  }

  function request(args) {
    if (!args.scriptId || typeof args.scriptId !== 'string') throw Error('需要当前扩展身份')
    const owner = createHash('sha256').update(args.scriptId).digest('hex')
    const file = 'cache/cocktail-plus/'+owner+'.json'
    const task = (pending.get(file) || Promise.resolve()).then(() => execute(file,args))
    const tail = task.catch(() => {})
    pending.set(file, tail)
    return task.finally(() => { if (pending.get(file) === tail) pending.delete(file) })
  }
  return {request}
}
