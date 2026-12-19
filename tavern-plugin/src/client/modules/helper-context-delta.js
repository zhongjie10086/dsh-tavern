// The host owns this baseline. Only signatures survive between updates, so a
// script's optimistic edits and RPC replies cannot change the comparison data.
const messageJsonCache = new WeakMap();
const immutableContextMessageNodes = new WeakSet();
function isImmutableContextMessage(value, visiting = new WeakSet()) {
    if (value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (!value || typeof value !== "object") return false;
    if (immutableContextMessageNodes.has(value)) return true;
    if (!Object.isFrozen(value) || visiting.has(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype && prototype !== Array.prototype) return false;
    visiting.add(value);
    for (const key of Reflect.ownKeys(value)) {
        const property = Object.getOwnPropertyDescriptor(value, key);
        if (typeof key !== "string" || !Object.hasOwn(property, "value") || !isImmutableContextMessage(property.value, visiting)) {
            visiting.delete(value); return false;
        }
    }
    visiting.delete(value);
    immutableContextMessageNodes.add(value);
    return true;
}
function serializeContextMessage(item) {
    if (item === null || typeof item !== "object") return JSON.stringify(item);
    if ("toJSON" in Object.prototype || "toJSON" in Array.prototype) return JSON.stringify(item);
    // A shallow freeze can still contain writable variables. Never memoize
    // caller-owned mutable rows or freeze them merely to admit this cache.
    if (!isImmutableContextMessage(item)) return JSON.stringify(item);
    let cached = messageJsonCache.get(item);
    if (cached === undefined) {
        cached = JSON.stringify(item);
        messageJsonCache.set(item, cached);
    }
    return cached;
}
// Only used on the host's detached JSON.parse results. Never freeze the
// input view, script state, or arbitrary sender arguments.
function freezeScriptData(root) {
    const pending = [root];
    while (pending.length) {
        const value = pending.pop();
        for (const key of Object.keys(value)) {
            const child = value[key];
            if (child !== null && typeof child === "object") pending.push(child);
        }
        Object.freeze(value);
    }
}
const preparedScriptFields = new WeakMap();
function prepareScriptFields(context) {
    // Only these detached trees are shared unchanged by multiple projections.
    // Per-script subsets, audio, catalog and other live data stay on the normal path.
    for (const key of ["character", "worldbook", "regexScripts", "extensionSettings", "database"]) {
        const field = context[key];
        if (!Object.hasOwn(context, key) || !field || typeof field !== "object") continue;
        freezeScriptData(field);
        preparedScriptFields.set(field, null);
    }
}
function serializeScriptField(value) {
    const cached = preparedScriptFields.get(value);
    if (cached === undefined || "toJSON" in Object.prototype || "toJSON" in Array.prototype) return JSON.stringify(value);
    if (cached !== null) return cached;
    const json = JSON.stringify(value);
    preparedScriptFields.set(value, json);
    return json;
}
const preparedScriptHistories = new WeakMap();
function prepareScriptHistory(rows) {
    freezeScriptData(rows);
    preparedScriptHistories.set(rows, {});
}
function decorateScriptMessage(message, context) {
    message.is_user = message.role === "user";
    message.is_system = message.role === "system";
    if (!message.name) message.name = message.is_user ? context.playerName : context.characterName;
    message.mes = String(message.message || "");
}
function restoreLocalScriptHistory(json, context, previous) {
    const {chatId, branchId, lifecycleRevision, playerName, characterName} = context;
    if (previous && previous.chatId === chatId && previous.branchId === branchId &&
        previous.lifecycleRevision === lifecycleRevision && previous.playerName === playerName &&
        previous.characterName === characterName && previous.json === json) {
        context.messages = previous.rows;
        return previous;
    }
    const {messages: rows} = JSON.parse(json);
    // A late toJSON hook can also omit the field or return a non-array.
    if (rows === undefined) delete context.messages;
    else context.messages = rows;
    if (!Array.isArray(rows)) return null;
    for (const row of rows) decorateScriptMessage(row, context);
    prepareScriptHistory(rows);
    return {chatId, branchId, lifecycleRevision, playerName, characterName, json, rows};
}
function scriptHistoryEncoding(rows) {
    const history = preparedScriptHistories.get(rows);
    if (!history || "toJSON" in Object.prototype || "toJSON" in Array.prototype) return null;
    history.signatures ||= rows.map(row => JSON.stringify(row));
    return history;
}
// Only the private SP host passes rows from its pinned JSON history. Add ST
// fields on a new object. The frame document and update receiver keep their
// JSON copy boundary (including independent variables and swipes_data).
const ownedDecorations = new WeakMap();
function decorateOwnedHistory(messages, context, decorate) {
    const {playerName, characterName} = context;
    return messages.map(row => {
        const cached = ownedDecorations.get(row);
        if (cached && cached.playerName === playerName && cached.characterName === characterName) return cached.message;
        const message = {...row};
        decorate(message);
        Object.freeze(message);
        immutableContextMessageNodes.add(message);
        ownedDecorations.set(row, {playerName, characterName, message});
        return message;
    });
}
function createTavernScriptContextSender() {
    let sequence = 0, fields = new Map(), messages = [], identity = "";
    function encode(context, force) {
        const nextIdentity = JSON.stringify([context.chatId, context.branchId, context.lifecycleRevision]);
        const history = scriptHistoryEncoding(context.messages);
        // Sibling documents are created synchronously before load. Only the
        // row signatures are needed once the first sender consumes this view.
        if (history) history.literal = null;
        const values = new Map(), nextMessages = history?.signatures || (context.messages || []).map(serializeContextMessage);
        for (const key of Object.keys(context)) if (key !== "messages" && !["__proto__", "constructor", "prototype"].includes(key)) values.set(key, serializeScriptField(context[key]));
        const snapshot = force || sequence === 0 || nextIdentity !== identity;
        const set = {}, remove = [], replace = [];
        if (!snapshot) {
            for (const [key, value] of values) if (fields.get(key) !== value) set[key] = context[key];
            for (const key of fields.keys()) if (!values.has(key)) remove.push(key);
            if (messages !== nextMessages) {
                // All frames sharing these two host views have the same changed
                // row indices, even though their settings and sequences differ.
                let changed = history?.changes?.get(messages);
                if (!changed) {
                    changed = [];
                    for (let i = 0; i < nextMessages.length; i++) if (messages[i] !== nextMessages[i]) changed.push(i);
                    if (history) (history.changes ||= new WeakMap()).set(messages, changed);
                }
                for (const i of changed) replace.push([i, context.messages[i]]);
            }
            if (!Object.keys(set).length && !remove.length && !replace.length && messages.length === nextMessages.length) return null;
        }
        const update = snapshot ? { version: 1, kind: "snapshot", sequence: ++sequence, context }
            : { version: 1, kind: "patch", baseSequence: sequence, sequence: ++sequence, set, remove, messages: { length: nextMessages.length, replace } };
        fields = values; messages = nextMessages; identity = nextIdentity;
        return update;
    }
    return { encode };
}

// Transport sequence is separate from Chat revisions: settings, audio and
// independent RPC receipts can change without advancing the Chat journal.
function applyTavernScriptContextUpdate(previous, update) {
    const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    if (update.version !== 1) throw Error("不支持的脚本上下文协议");
    if (update.kind === "snapshot") return copy(update.context || {});
    if (update.kind !== "patch") throw Error("脚本上下文更新无效");
    const next = Object.assign({}, previous), safe = key => !["__proto__", "constructor", "prototype"].includes(key);
    for (const [key, value] of Object.entries(update.set || {})) if (safe(key)) next[key] = copy(value);
    for (const key of update.remove || []) if (safe(key)) delete next[key];
    next.messages = (previous.messages || []).slice(0, update.messages.length);
    for (const [index, value] of update.messages.replace) next.messages[index] = copy(value);
    return next;
}
