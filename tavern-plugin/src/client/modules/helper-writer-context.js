// Serialized into one iframe. Ownership never crosses its document/lifecycle boundary.
function createTavernWriterContext(win, revision, sourceScript, eventActive) {
  let synchronous, sequence = 0;
  const pending = new Map();
  const prefix = "dshTavernAwait" + Math.random().toString(36).slice(2) + "_";
  const frame = new RegExp("\\b(" + prefix + "[0-9]+)\\b");
  function callStack() {
    const limit = Error.stackTraceLimit;
    if (typeof limit !== "number" || limit >= 48) return new Error().stack;
    try { Error.stackTraceLimit = 48; return new Error().stack; }
    finally { Error.stackTraceLimit = limit; }
  }
  function current(stack) {
    if (synchronous) return synchronous;
    if (!pending.size) return undefined;
    const marker = frame.exec(stack || callStack());
    return marker && pending.get(marker[1]) || undefined;
  }
  function run(owner, fn, receiver, args) {
    const previous = synchronous;
    synchronous = owner;
    let result;
    try { result = fn.apply(receiver, args); } finally { synchronous = previous; }
    if (!result || typeof result.then !== "function") return result;
    // V8 links an awaited continuation to this named frame. Concurrent callbacks
    // have separate markers. Missing async stack information proves no ownership.
    const name = prefix + ++sequence;
    pending.set(name, owner);
    return { async [name]() {
      try { return await result; } finally { pending.delete(name); }
    } }[name]();
  }
  function registration() {
    const stack = callStack();
    const active = current(stack);
    if (active) return active;
    const scriptId = sourceScript(stack);
    return scriptId ? { scriptId, eventId: "", lifecycleRevision: revision() } : null;
  }
  for (const name of ["setTimeout", "setInterval", "queueMicrotask", "requestAnimationFrame"]) {
    const schedule = win[name];
    if (typeof schedule !== "function") continue;
    // Keep Web API methods non-constructible. The extension window binds these
    // methods to the real Window, while leaving actual constructors intact.
    Object.assign(win, { [name](callback, ...args) {
      const owner = typeof callback === "function" && registration();
      if (!owner) return schedule.call(this, callback, ...args);
      // Repeating UI work has its own delivery lifetime.
      const bound = name === "setInterval" ? { ...owner, eventId: "" } : owner;
      return schedule.call(this, function(...values) {
        const delivered = bound.eventId && !eventActive(bound.eventId) ? { ...bound, eventId: "" } : bound;
        return run(delivered, callback, this, values);
      }, ...args);
    } });
  }
  const proto = win.EventTarget?.prototype;
  if (proto) {
    const add = proto.addEventListener, remove = proto.removeEventListener;
    const byTarget = new WeakMap();
    const key = (type, opts) => String(type) + (typeof opts === "boolean" ? opts : Boolean(opts?.capture));
    Object.assign(proto, {
      addEventListener(type, handler, opts) {
        const owner = typeof handler === "function" && registration();
        if (typeof handler !== "function" || opts?.signal?.aborted) return add.call(this, type, handler, opts);
        let byHandler = byTarget.get(this);
        if (!byHandler) byTarget.set(this, byHandler = new WeakMap());
        let entries = byHandler.get(handler);
        if (!entries) byHandler.set(handler, entries = new Map());
        const id = key(type, opts);
        let entry = entries.get(id);
        if (!entry || entry.signal?.aborted) {
          const bound = owner && { ...owner, eventId: "" };
          entry = { signal: opts?.signal, listener: !bound && !opts?.once ? handler : function(...values) {
            if (opts?.once) entries.delete(id);
            return bound ? run(bound, handler, this, values) : handler.apply(this, values);
          } };
          entries.set(id, entry);
        }
        return add.call(this, type, entry.listener, opts);
      },
      removeEventListener(type, handler, opts) {
        const entries = byTarget.get(this)?.get(handler), id = key(type, opts), entry = entries?.get(id);
        if (entry) entries.delete(id);
        return remove.call(this, type, entry?.listener || handler, opts);
      }
    });
  }
  return { current, run };
}
