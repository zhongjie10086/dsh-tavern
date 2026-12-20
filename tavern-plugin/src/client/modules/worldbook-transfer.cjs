/** Same transport for script frames, message frames and the native ST facade. */
function createTavernWorldbookTransfer(options) {
  const call = options.call, native = options.native === true, cache = new Map();
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const field = native ? 'worldInfo' : 'worldbook';
  let scope;
  function key(name) {
    const next = options.scope ? options.scope() : '';
    if (scope !== next) { cache.clear(); scope = next; }
    return String(name || 'current');
  }
  function assertScope(captured) {
    if ((options.scope ? options.scope() : '') === captured) return;
    cache.clear();
    throw new Error('对话或脚本生命周期已变化；世界书操作回执属于原对话，请重新读取');
  }
  function rows(book) { return native ? Object.values(book.entries || {}) : book.entries || []; }
  function remember(name, result) {
    if (!result || !result[field] || !Array.isArray(native ? Object.values(result[field].entries || {}) : result[field].entries)) throw new Error('世界书读取回执无效');
    // Keep the private baseline as JSON. Each successful read still returns
    // its own writable document, including when the host confirms a version.
    const text = JSON.stringify(result[field]), book = JSON.parse(text);
    cache.set(key(name), { version: result.version, text, title: typeof book.name === 'string' ? book.name : copy(book.name) });
    // Limit retained books; eviction only costs a fresh full read.
    while (cache.size > 16) cache.delete(cache.keys().next().value);
    return { ...result, [field]: book };
  }
  async function read(name) {
    const entry = cache.get(key(name)), capturedScope = scope;
    const result = await call(native ? 'loadTavernWorldInfo' : 'getTavernHelperWorldbook', { name, ...(entry?.version ? { knownVersion: entry.version } : {}) });
    assertScope(capturedScope);
    if (result?.unchanged) {
      if (!entry || result.version !== entry.version) throw new Error('世界书缓存版本与回执不一致');
      return { version: entry.version, [field]: JSON.parse(entry.text) };
    }
    return remember(name, result);
  }
  function patchFor(expected, desired, version) {
    if (native) {
      if (!desired.entries || typeof desired.entries !== 'object' || Array.isArray(desired.entries)) return null;
      if (Object.entries(desired.entries).some(([id, row]) => !row || String(row.uid) !== id)) return null;
      const metadata = book => Object.fromEntries(Object.entries(book).filter(([name]) => name !== 'entries'));
      if (!equal(metadata(expected), metadata(desired))) return null;
    }
    const before = rows(expected), after = rows(desired), old = new Map(before.map(row => [String(row.uid), row]));
    const seen = new Set(), retained = []; let sawAddition = false;
    for (const row of after) {
      if (row.uid === undefined && !native) { sawAddition = true; continue; }
      const id = String(row.uid);
      if (seen.has(id)) return null;
      if (!native && old.has(id) && sawAddition) return null;
      if (!old.has(id)) sawAddition = true;
      seen.add(id); if (old.has(id)) retained.push(id);
    }
    if (!native && !equal(retained, before.filter(row => seen.has(String(row.uid))).map(row => String(row.uid)))) return null;
    return { format: native ? 'native' : 'helper', expectedVersion: version,
      upserts: after.filter(row => row.uid === undefined || !equal(old.get(String(row.uid)), row)),
      deletedUids: before.filter(row => !seen.has(String(row.uid))).map(row => row.uid) };
  }
  async function fullWrite(name, desired, expected) {
    key(name); const capturedScope = scope;
    try {
      const result = await call(native ? 'saveTavernWorldInfo' : 'replaceTavernHelperWorldbook', native
        ? { name, worldInfo: copy(desired), expectedWorldInfo: copy(expected) }
        : { name, entries: copy(desired.entries), expectedEntries: copy(expected.entries) });
      assertScope(capturedScope); return remember(name, result);
    } catch (error) { cache.delete(key(name)); throw error; }
  }
  async function write(name, desired, expected) {
    const cacheKey = key(name), entry = cache.get(cacheKey), capturedScope = scope;
    const patch = entry?.version && entry.text === JSON.stringify(expected) ? patchFor(expected, desired, entry.version) : null;
    if (!patch) return fullWrite(name, desired, expected);
    let result;
    try { result = await call('patchTavernHelperWorldbook', { name, patch }); assertScope(capturedScope); }
    catch (error) { cache.delete(cacheKey); throw error; } // Unknown commit outcome is never replayed.
    if (result?.conflict === true && result.updated === false && result.code === 'WORLD_BOOK_VERSION_CONFLICT') {
      // This receipt proves no write. The existing complete API performs one
      // three-way merge using the original baseline; it does not rerun user code.
      await read(name);
      return fullWrite(name, desired, expected);
    }
    if (!result?.delta || !Array.isArray(result.delta.order) || !Array.isArray(result.delta.entries) || typeof result.version !== 'string') {
      cache.delete(cacheKey); throw new Error('世界书保存回执不完整，请重新读取确认结果');
    }
    const entries = new Map(rows(expected).map(row => [String(row.uid), row]));
    for (const row of result.delta.entries) entries.set(String(row.uid), row);
    const ids = new Set(), ordered = result.delta.order.map(uid => {
      const id = String(uid);
      if (ids.has(id) || !entries.has(id)) throw new Error('世界书保存回执条目不完整');
      ids.add(id); return entries.get(id);
    });
    const book = native ? { ...result.delta.metadata, entries: Object.fromEntries(ordered.map(row => [row.uid, row])) }
      : { name: result.delta.name, entries: ordered };
    return remember(name, { ...result, [field]: book });
  }
  return { read, write, writeEntries(name, entries, expectedEntries) {
    const title = cache.get(key(name))?.title || String(name || 'current');
    return write(name, { name: title, entries }, { name: title, entries: expectedEntries });
  }, clear() { cache.clear(); } };
}
if (typeof module !== 'undefined' && typeof module.filename === 'string') module.exports = createTavernWorldbookTransfer;
