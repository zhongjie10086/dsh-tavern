function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function array(value) {
  return Array.isArray(value) ? value : []
}

function numberOr(value, fallback) {
  const next = Number(value)
  return Number.isFinite(next) ? next : fallback
}

function explicitEntryId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
  }
  return null
}

function legacyStringId(entry) {
  return typeof entry?.id === 'string' && entry.id.trim() !== '' && explicitEntryId(entry.id) === null
}

function resolveEmbeddedEntryUids(entries) {
  const list = array(entries)
  const reserved = new Set()
  const assigned = new Array(list.length).fill(null)

  for (let index = 0; index < list.length; index++) {
    const explicit = explicitEntryId(list[index]?.id)
    if (explicit !== null && !reserved.has(explicit)) {
      assigned[index] = explicit
      reserved.add(explicit)
    }
  }

  // An external editor may have added a numeric ID since the fallback was saved.
  // Author-provided IDs always win, regardless of entry order.
  for (let index = 0; index < list.length; index++) {
    if (assigned[index] !== null || !legacyStringId(list[index])) continue
    const pinned = explicitEntryId(list[index].extensions?.dsh_tavern_uid)
    if (pinned !== null && !reserved.has(pinned)) {
      assigned[index] = pinned
      reserved.add(pinned)
    }
  }

  let nextFree = 0
  for (let index = 0; index < list.length; index++) {
    if (assigned[index] !== null) continue
    let candidate
    if (!reserved.has(index)) {
      candidate = index
    } else {
      if (nextFree < index) nextFree = index
      while (reserved.has(nextFree)) nextFree++
      candidate = nextFree++
    }
    assigned[index] = candidate
    reserved.add(candidate)
  }

  return assigned
}

// A deletion shifts indices and can promote a duplicate ID to the first occurrence.
// Persist fallback UIDs before splicing, keeping legacy string IDs available to card scripts.
export function pinEmbeddedEntryUids(entries) {
  const uids = resolveEmbeddedEntryUids(entries)
  for (const [index, entry] of entries.entries()) {
    const uid = uids[index]
    if (explicitEntryId(entry?.id) === uid) continue
    if (legacyStringId(entry)) {
      if (entry.extensions?.dsh_tavern_uid === uid) continue
      entries[index] = { ...entry, extensions: { ...entry.extensions, dsh_tavern_uid: uid } }
    } else {
      entries[index] = { ...entry, id: uid }
    }
  }
  return uids
}

/** Allocate non-negative safe-integer UIDs without colliding with reserved ones, wrapping past MAX_SAFE_INTEGER to free low IDs. */
export function createWorldBookUidAllocator(used = []) {
  const reserved = new Set()
  let next = 0
  for (const value of used) {
    const uid = explicitEntryId(value)
    if (uid === null) continue
    reserved.add(uid)
    if (uid >= next) next = uid + 1
  }
  return function allocate(requested) {
    if (requested === undefined) {
      while (!Number.isSafeInteger(next) || reserved.has(next)) {
        next = Number.isSafeInteger(next) ? next + 1 : 0
      }
      const id = next
      reserved.add(id)
      next = id + 1
      return id
    }
    if (typeof requested !== 'number' || !Number.isSafeInteger(requested) || requested < 0 || reserved.has(requested)) {
      throw new Error('世界书条目编号无效或重复')
    }
    reserved.add(requested)
    if (requested >= next) next = requested + 1
    return requested
  }
}

function booleanOrNull(value) {
  return typeof value === 'boolean' ? value : null
}

function extensionValue(entry, names, fallback) {
  const extensions = object(entry && entry.extensions) || {}
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(extensions, name)) return extensions[name]
  }
  return fallback
}

function hasOwn(value, name) {
  return value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, name)
}

function identifyDocument(document) {
  const raw = object(document)
  if (raw === null) throw new Error('世界书必须是 JSON 对象')
  if (object(raw.data) && object(raw.data.character_book)) return { format: 'card-embedded', book: raw.data.character_book }
  if (object(raw.character_book)) return { format: 'card-embedded', book: raw.character_book }
  if (Array.isArray(raw.entries)) return { format: 'character-book', book: raw }
  if (object(raw.entries)) return { format: 'sillytavern-worldbook', book: raw }
  throw new Error('无法识别世界书：需要 entries 对象、character_book，或 entries 数组')
}

function entryProjection(entry, sourceRef, format, index, resolvedUid) {
  const embedded = format !== 'sillytavern-worldbook'
  const extensions = object(entry.extensions) || {}
  const primaryKeys = array(embedded ? entry.keys : entry.key).map(str)
  const secondaryKeys = array(embedded ? entry.secondary_keys : entry.keysecondary).map(str)
  const enabled = embedded ? entry.enabled !== false : entry.disable !== true
  const order = numberOr(embedded ? entry.insertion_order : entry.order, 100)
  const displayIndex = numberOr(embedded ? extensionValue(entry, ['display_index', 'displayIndex'], index) : entry.displayIndex, index)
  return {
    ref: sourceRef,
    sourceUid: embedded ? resolvedUid : (entry.uid ?? sourceRef.replace(/^entry:/, '')),
    sourcePath: embedded ? 'entries/' + index : 'entries/' + sourceRef.replace(/^entry:/, ''),
    title: str(entry.comment || entry.name).trim() || (primaryKeys[0] || '世界书条目 ' + (index + 1)),
    comment: str(entry.comment || entry.name),
    content: str(entry.content),
    enabled,
    primaryKeys,
    secondaryKeys,
    constant: entry.constant === true,
    selective: entry.selective === true,
    selectiveLogic: numberOr(embedded ? extensionValue(entry, ['selective_logic', 'selectiveLogic'], 0) : entry.selectiveLogic, 0),
    vectorized: embedded ? extensionValue(entry, ['vectorized'], false) === true : entry.vectorized === true,
    order,
    displayIndex,
    position: embedded ? str(extensionValue(entry, ['position'], entry.position || 'after_char')) : numberOr(entry.position, 0),
    depth: numberOr(embedded ? extensionValue(entry, ['depth'], 4) : entry.depth, 4),
    role: numberOr(embedded ? extensionValue(entry, ['role'], 0) : entry.role, 0),
    probabilityEnabled: embedded ? extensionValue(entry, ['use_probability', 'useProbability'], true) !== false : entry.useProbability !== false,
    probability: numberOr(embedded ? extensionValue(entry, ['probability'], 100) : entry.probability, 100),
    scanDepth: embedded ? extensionValue(entry, ['scan_depth'], null) : (entry.scanDepth ?? null),
    caseSensitive: embedded ? booleanOrNull(entry.case_sensitive ?? extensionValue(entry, ['case_sensitive'], null)) : booleanOrNull(entry.caseSensitive),
    matchWholeWords: embedded ? booleanOrNull(extensionValue(entry, ['match_whole_words'], null)) : booleanOrNull(entry.matchWholeWords),
    excludeRecursion: embedded ? extensionValue(entry, ['exclude_recursion'], false) === true : entry.excludeRecursion === true,
    preventRecursion: embedded ? extensionValue(entry, ['prevent_recursion'], false) === true : entry.preventRecursion === true,
    delayUntilRecursion: embedded ? extensionValue(entry, ['delay_until_recursion'], 0) : (entry.delayUntilRecursion ?? 0),
    group: str(embedded ? extensionValue(entry, ['group'], '') : entry.group),
    sticky: embedded ? extensionValue(entry, ['sticky'], null) : (entry.sticky ?? null),
    cooldown: embedded ? extensionValue(entry, ['cooldown'], null) : (entry.cooldown ?? null),
    delay: embedded ? extensionValue(entry, ['delay'], null) : (entry.delay ?? null),
    rawEntry: clone(entry),
  }
}

function diagnosticsOf(book, format, entries) {
  const diagnostics = []
  const refs = new Set()
  for (const entry of entries) {
    if (refs.has(entry.ref)) diagnostics.push({ level: 'warning', message: '条目编号重复：' + entry.ref })
    refs.add(entry.ref)
    for (const key of entry.primaryKeys) {
      if (!key.startsWith('/')) continue
      const match = /^\/(.*)\/([dgimsuvy]*)$/.exec(key)
      if (!match) { diagnostics.push({ level: 'warning', ref: entry.ref, message: '正则触发词格式无法识别：' + key }); continue }
      try { new RegExp(match[1], match[2]) } catch { diagnostics.push({ level: 'warning', ref: entry.ref, message: '正则触发词无效：' + key }) }
    }
  }
  if (format === 'sillytavern-worldbook' && Array.isArray(book.entries)) diagnostics.push({ level: 'error', message: '独立世界书 entries 应为对象' })
  return diagnostics
}

export function inspectWorldBookDocument(document, options = {}) {
  const identified = identifyDocument(document)
  const book = identified.book
  const uids = identified.format === 'sillytavern-worldbook' ? null : resolveEmbeddedEntryUids(book.entries)
  const records = identified.format === 'sillytavern-worldbook'
    ? Object.entries(book.entries).map(function ([key, entry], index) { return { ref: 'entry:' + key, entry: object(entry) || {}, index } })
    : array(book.entries).map(function (entry, index) { return { ref: 'entry:' + index, entry: object(entry) || {}, index } })
  const entries = records.map(function (record) { return entryProjection(record.entry, record.ref, identified.format, record.index, uids?.[record.index]) })
  const fallbackName = str(options.filename).replace(/\.[^.]+$/, '')
  return {
    format: identified.format,
    displayName: str(book.name).trim() || fallbackName || '未命名世界书',
    description: str(book.description),
    entryCount: entries.length,
    enabledCount: entries.filter(function (entry) { return entry.enabled }).length,
    entries,
    diagnostics: diagnosticsOf(book, identified.format, entries),
    raw: clone(book),
  }
}

function standaloneEntryFromEmbedded(value, uid) {
  const entry = object(value) || {}
  const extensions = object(entry.extensions) || {}
  const position = extensionValue(entry, ['position'], entry.position === 'after_char' ? 1 : 0)
  const exported = Object.assign({}, clone(entry), {
    uid,
    key: array(entry.keys).map(str),
    keysecondary: array(entry.secondary_keys).map(str),
    comment: str(entry.comment || entry.name),
    content: str(entry.content),
    selective: entry.selective === true,
    order: numberOr(entry.insertion_order, 100),
    position: numberOr(position, entry.position === 'after_char' ? 1 : 0),
    disable: entry.enabled === false,
    extensions: clone(extensions)
  })
  delete exported.id
  delete exported.keys
  delete exported.secondary_keys
  delete exported.enabled
  delete exported.insertion_order
  delete exported.case_sensitive

  const optional = [
    ['displayIndex', ['display_index', 'displayIndex']],
    ['selectiveLogic', ['selective_logic', 'selectiveLogic']],
    ['vectorized', ['vectorized']],
    ['depth', ['depth']],
    ['role', ['role']],
    ['useProbability', ['use_probability', 'useProbability']],
    ['probability', ['probability']],
    ['scanDepth', ['scan_depth']],
    ['matchWholeWords', ['match_whole_words']],
    ['excludeRecursion', ['exclude_recursion']],
    ['preventRecursion', ['prevent_recursion']],
    ['delayUntilRecursion', ['delay_until_recursion']],
    ['group', ['group']],
    ['sticky', ['sticky']],
    ['cooldown', ['cooldown']],
    ['delay', ['delay']]
  ]
  for (const [target, names] of optional) {
    const name = names.find(function (candidate) { return hasOwn(extensions, candidate) })
    if (name !== undefined) exported[target] = clone(extensions[name])
  }
  if (hasOwn(entry, 'case_sensitive') || hasOwn(extensions, 'case_sensitive')) {
    exported.caseSensitive = booleanOrNull(entry.case_sensitive ?? extensions.case_sensitive)
  }
  return exported
}

/** Convert any supported source into SillyTavern's standalone World Info shape. */
export function exportSillyTavernWorldBook(document) {
  const identified = identifyDocument(document)
  if (identified.format === 'sillytavern-worldbook') return clone(identified.book)
  const book = identified.book
  const exported = clone(book)
  exported.originalData = clone(book)
  exported.entries = {}
  const entries = array(book.entries)
  const uids = resolveEmbeddedEntryUids(entries)
  entries.forEach(function (entry, index) {
    const converted = standaloneEntryFromEmbedded(entry, uids[index])
    exported.entries[String(converted.uid)] = converted
  })
  return exported
}

function embeddedEntryFromStandalone(value, uid, original, replace = false) {
  const entry = object(value) || {}
  const previous = object(original) || {}
  const extensions = Object.assign({}, replace ? {} : object(previous.extensions) || {}, object(entry.extensions) || {})
  const position = numberOr(entry.position, 0)
  const exported = Object.assign({}, clone(replace ? entry : previous), {
    id: uid,
    keys: array(entry.key).map(str),
    secondary_keys: array(entry.keysecondary).map(str),
    comment: str(entry.comment || entry.name),
    content: str(entry.content),
    selective: entry.selective === true,
    insertion_order: numberOr(entry.order, 100),
    enabled: entry.disable !== true,
    position: position === 1 ? 'after_char' : 'before_char',
    extensions
  })
  if (legacyStringId(previous)) {
    exported.id = previous.id
    extensions.dsh_tavern_uid = uid
  }
  // Only an explicit false enables MVU keyword screening. Unset case sensitivity
  // inherits from the book, including after an editor clears a previous override.
  if (hasOwn(entry, 'constant')) exported.constant = entry.constant
  else delete exported.constant
  delete extensions.case_sensitive
  delete extensions.match_whole_words
  if (hasOwn(entry, 'caseSensitive')) exported.case_sensitive = booleanOrNull(entry.caseSensitive)
  else delete exported.case_sensitive
  const optional = [
    ['displayIndex', 'display_index'],
    ['selectiveLogic', 'selective_logic'],
    ['vectorized', 'vectorized'],
    ['depth', 'depth'],
    ['role', 'role'],
    ['useProbability', 'use_probability'],
    ['probability', 'probability'],
    ['scanDepth', 'scan_depth'],
    ['matchWholeWords', 'match_whole_words'],
    ['excludeRecursion', 'exclude_recursion'],
    ['preventRecursion', 'prevent_recursion'],
    ['delayUntilRecursion', 'delay_until_recursion'],
    ['group', 'group'],
    ['sticky', 'sticky'],
    ['cooldown', 'cooldown'],
    ['delay', 'delay']
  ]
  extensions.position = position
  for (const [source, target] of optional) {
    if (replace) { delete exported[source]; delete extensions[source]; delete extensions[target] }
    if (hasOwn(entry, source)) extensions[target] = clone(entry[source])
  }
  if (replace) {
    for (const key of ['uid', 'key', 'keysecondary', 'order', 'disable', 'caseSensitive']) delete exported[key]
  }
  return exported
}

/** Convert any supported source into a Character Card character_book. */
export function exportCharacterBook(document, options = {}) {
  const identified = identifyDocument(document)
  if (identified.format !== 'sillytavern-worldbook') return clone(identified.book)
  const book = identified.book
  const original = options.replace ? {} : object(book.originalData) || {}
  const exported = clone(options.replace ? book : original)
  if (options.replace) delete exported.originalData
  if (hasOwn(book, 'name')) exported.name = str(book.name)
  if (hasOwn(book, 'description')) exported.description = str(book.description)
  for (const key of ['scan_depth', 'token_budget', 'recursive_scanning', 'case_sensitive', 'match_whole_words']) {
    if (hasOwn(book, key)) exported[key] = clone(book[key])
    else if (key === 'case_sensitive' || key === 'match_whole_words') delete exported[key]
  }
  exported.extensions = Object.assign({}, object(original.extensions) || {}, object(book.extensions) || {})
  const originalEntries = array(options.originalEntries ?? original.entries)
  const originalUids = resolveEmbeddedEntryUids(originalEntries)
  const originals = new Map(originalEntries.map(function (entry, index) {
    return [originalUids[index], entry]
  }))
  exported.entries = Object.entries(book.entries).map(function ([key, entry], index) {
    const uid = numberOr(entry?.uid ?? key, index)
    return embeddedEntryFromStandalone(entry, uid, originals.get(uid), options.replace === true)
  })
  return exported
}

// Field vocabulary accepted by entry patches; anything else would be dropped silently.
// Field vocabulary assignKnownPatch accepts; anything else would be dropped silently. (upstream 8384d622)
export const WORLD_BOOK_PATCH_FIELDS = Object.freeze(['comment', 'content', 'enabled', 'primaryKeys', 'secondaryKeys', 'constant', 'selective', 'order', 'caseSensitive', 'displayIndex', 'selectiveLogic', 'vectorized', 'position', 'depth', 'role', 'probabilityEnabled', 'probability', 'scanDepth', 'matchWholeWords', 'excludeRecursion', 'preventRecursion', 'group', 'delayUntilRecursion', 'sticky', 'cooldown', 'delay', 'helperExtra'])

/** Reject a misspelled entry field (e.g. keys) instead of silently dropping it. */
export function assertWorldBookPatchFields(operations) {
  for (const operation of Array.isArray(operations) ? operations : []) {
    const fields = Object.keys(object(operation?.entry) || {}).concat(Object.keys(object(operation?.patch) || {}))
    const unknown = fields.filter(field => !WORLD_BOOK_PATCH_FIELDS.includes(field))
    if (unknown.length) throw new Error('世界书条目不支持字段 ' + unknown.join('、') + (unknown.some(field => /^(keys?|secondary_keys|keysecondary)$/.test(field)) ? '；关键词请用 primaryKeys / secondaryKeys' : '') + '。可用字段：' + WORLD_BOOK_PATCH_FIELDS.join('、'))
  }
}

function assignKnownPatch(entry, patch, format) {
  const embedded = format !== 'sillytavern-worldbook'
  const extensions = Object.assign({}, object(entry.extensions) || {})
  function has(name) { return Object.prototype.hasOwnProperty.call(patch, name) }
  if (has('comment')) entry.comment = str(patch.comment)
  if (has('content')) entry.content = str(patch.content)
  if (has('enabled')) { if (embedded) entry.enabled = patch.enabled === true; else entry.disable = patch.enabled !== true }
  if (has('primaryKeys')) entry[embedded ? 'keys' : 'key'] = array(patch.primaryKeys).map(str)
  if (has('secondaryKeys')) entry[embedded ? 'secondary_keys' : 'keysecondary'] = array(patch.secondaryKeys).map(str)
  if (has('constant')) entry.constant = patch.constant === true
  if (has('selective')) entry.selective = patch.selective === true
  if (has('order')) entry[embedded ? 'insertion_order' : 'order'] = numberOr(patch.order, 100)
  if (has('caseSensitive')) {
    if (embedded) {
      delete extensions.case_sensitive
      entry.case_sensitive = booleanOrNull(patch.caseSensitive)
    } else entry.caseSensitive = booleanOrNull(patch.caseSensitive)
  }
  if (has('displayIndex')) { if (embedded) extensions.display_index = numberOr(patch.displayIndex, 0); else entry.displayIndex = numberOr(patch.displayIndex, 0) }
  if (has('selectiveLogic')) { if (embedded) extensions.selective_logic = numberOr(patch.selectiveLogic, 0); else entry.selectiveLogic = numberOr(patch.selectiveLogic, 0) }
  if (has('vectorized')) { if (embedded) extensions.vectorized = patch.vectorized === true; else entry.vectorized = patch.vectorized === true }
  if (has('position')) { if (embedded) extensions.position = patch.position; else entry.position = numberOr(patch.position, 0) }
  if (has('depth')) { if (embedded) extensions.depth = numberOr(patch.depth, 4); else entry.depth = numberOr(patch.depth, 4) }
  if (has('role')) { if (embedded) extensions.role = numberOr(patch.role, 0); else entry.role = numberOr(patch.role, 0) }
  if (has('probabilityEnabled')) { if (embedded) extensions.use_probability = patch.probabilityEnabled === true; else entry.useProbability = patch.probabilityEnabled === true }
  if (has('probability')) { if (embedded) extensions.probability = numberOr(patch.probability, 100); else entry.probability = numberOr(patch.probability, 100) }
  if (has('scanDepth')) { if (embedded) extensions.scan_depth = patch.scanDepth; else entry.scanDepth = patch.scanDepth }
  if (has('matchWholeWords')) { if (embedded) extensions.match_whole_words = booleanOrNull(patch.matchWholeWords); else entry.matchWholeWords = booleanOrNull(patch.matchWholeWords) }
  if (has('excludeRecursion')) { if (embedded) extensions.exclude_recursion = patch.excludeRecursion === true; else entry.excludeRecursion = patch.excludeRecursion === true }
  if (has('preventRecursion')) { if (embedded) extensions.prevent_recursion = patch.preventRecursion === true; else entry.preventRecursion = patch.preventRecursion === true }
  if (has('group')) { if (embedded) extensions.group = str(patch.group); else entry.group = str(patch.group) }
  for (const [field, embeddedField] of [['delayUntilRecursion', 'delay_until_recursion'], ['sticky', 'sticky'], ['cooldown', 'cooldown'], ['delay', 'delay']]) {
    if (has(field)) { if (embedded) extensions[embeddedField] = patch[field]; else entry[field] = patch[field] }
  }
  if (has('helperExtra')) extensions.dsh_tavern_helper_extra = clone(object(patch.helperExtra) || {})

  if (embedded || has('helperExtra')) entry.extensions = extensions
  return entry
}

// Resolve references against the original list. A second splice at the same
// position would otherwise delete the next entry, even with descending deletes.
function checkedOperations(request, embedded) {
  const list = Array.isArray(request) ? request : (request ? [request] : [])
  const seen = new Map()
  return list.map(operation => {
    if (!object(operation)) throw new Error('世界书修改必须是对象')
    const { op, ref } = operation
    if (op === 'add') return operation
    if (op !== 'update' && op !== 'delete') throw new Error('未知世界书操作: ' + str(op))
    const key = typeof ref === 'string' ? ref.replace(/^entry:/, '') : (Number.isSafeInteger(ref) ? String(ref) : '')
    if (!key.trim() || (embedded && !/^(0|[1-9]\d*)$/.test(key))) throw new Error('世界书条目编号无效或缺失')
    if (seen.has(key) && (op === 'delete' || seen.get(key) === 'delete')) throw new Error('世界书条目删除重复或与修改冲突: ' + ref)
    seen.set(key, op)
    return { ...operation, key }
  })
}

export function updateWorldBookDocument(document, request = {}) {
  const source = clone(document)
  const identified = identifyDocument(source)
  const book = identified.book
  if (Object.prototype.hasOwnProperty.call(request, 'name')) book.name = str(request.name)
  if (Object.prototype.hasOwnProperty.call(request, 'description')) book.description = str(request.description)
  const embedded = identified.format !== 'sillytavern-worldbook'
  const operations = checkedOperations(request.operations, embedded)
  if (embedded && operations.some(operation => operation.op === 'delete')) pinEmbeddedEntryUids(book.entries)
  // Every ref addresses the original document. Reserve explicit additions before
  // allocating automatic UIDs, even when an explicit add comes last in the batch.
  const priority = { update: 0, delete: 1, add: 2 }
  operations.sort((a, b) => priority[a.op] - priority[b.op] || (embedded && a.op === 'delete' ? Number(b.key) - Number(a.key) : 0))
  let allocate
  for (const operation of operations) {
    const { op, key } = operation
    if (op === 'add' && !allocate) {
      allocate = createWorldBookUidAllocator(embedded
        ? resolveEmbeddedEntryUids(book.entries)
        : [...Object.keys(book.entries), ...Object.values(book.entries).map(entry => entry?.uid)])
      for (const item of operations) if (item.op === 'add' && item.uid !== undefined) allocate(item.uid)
    }
    if (!embedded) {
      if (op === 'add') {
        const uid = operation.uid ?? allocate()
        const entry = assignKnownPatch({ uid, key: [], keysecondary: [], comment: '', content: '', disable: false, constant: false, selective: true, order: 100, position: 0, extensions: {} }, object(operation.entry) || {}, identified.format)
        book.entries[String(uid)] = entry
        continue
      }
      if (!Object.prototype.hasOwnProperty.call(book.entries, key)) throw new Error('世界书条目不存在: ' + operation.ref)
      if (op === 'delete') { delete book.entries[key]; continue }
      if (op === 'update') { book.entries[key] = assignKnownPatch(object(book.entries[key]) || {}, object(operation.patch) || {}, identified.format); continue }
    } else {
      if (op === 'add') {
        const id = operation.uid ?? allocate()
        const entry = assignKnownPatch({ id, keys: [], secondary_keys: [], comment: '', content: '', enabled: true, constant: false, selective: false, insertion_order: 100, position: 'after_char', extensions: {} }, object(operation.entry) || {}, identified.format)
        book.entries.push(entry)
        continue
      }
      const index = Number(key)
      if (!Number.isInteger(index) || index < 0 || index >= book.entries.length) throw new Error('世界书条目不存在: ' + operation.ref)
      if (op === 'delete') { book.entries.splice(index, 1); continue }
      if (op === 'update') { book.entries[index] = assignKnownPatch(object(book.entries[index]) || {}, object(operation.patch) || {}, identified.format); continue }
    }
    throw new Error('未知世界书操作: ' + op)
  }
  return { document: source, view: inspectWorldBookDocument(source) }
}

export function prepareWorldBookImport(payload) {
  const name = str(payload && payload.name).trim() || '未命名世界书.json'
  const text = str(payload && payload.text)
  let parsed
  try { parsed = JSON.parse(text) } catch (error) { throw new Error('世界书 JSON 无效: ' + error.message) }
  const identified = identifyDocument(parsed)
  const working = clone(identified.book)
  const view = inspectWorldBookDocument(working, { filename: name })
  if (!str(working.name).trim()) working.name = view.displayName
  return { name, originalText: text, working, view: inspectWorldBookDocument(working, { filename: name }) }
}
