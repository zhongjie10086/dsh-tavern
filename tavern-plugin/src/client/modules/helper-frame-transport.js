function createTavernHelperTransport(options) {
	const { parent, token, copy, identity, onContext, onEvent } = options;
	let nextId = 1;
	let contextSequence = 0, awaitingContext = false, unloading = false;
	const contextEvents = [];
	const pending = Object.create(null);
            const eventReceipts = new Map();
	function post(message) { parent.postMessage(Object.assign({}, message, { token: token }), "*"); }
	function request(method, args, identityOverride, trackReceipt = true) {
		// A card may replace its document; DOM listeners must be restored before RPC.
		options.listen(receive);
		const owner = Object.assign({}, identity(), identityOverride || {});
                if(unloading&&options.allowUnloadDrain?.()!==true)return Promise.reject(new Error("脚本窗口正在关闭，未接纳新的工作"));
                const promise = new Promise(function (resolve, reject) {
			const requestId = String(nextId++);
			pending[requestId] = { resolve: resolve, reject: reject, method: method, owner: owner };
			post(Object.assign({ type: "dsh-tavern-helper-call", requestId: requestId, method: method, args: copy(args || {}) }, owner));
		});
                if (owner.eventId && trackReceipt) {
                    let receipts = eventReceipts.get(owner.eventId);
                    if (!receipts) eventReceipts.set(owner.eventId, receipts = new Set());
                    // Observe rejections immediately even when a legacy callback omits await.
                    // A call a background runtime skipped as page-only wrote nothing (R8 Z61).
                    // An explicit owner (identityOverride.eventId) is a binding, not a guess.
                    const origin = options.writer && !(identityOverride && identityOverride.eventId) ? options.writer() : null;
                    const receipt = promise.then(() => null, error => {
                        if (error && error.dshForegroundOnly === true) return null;
                        if (origin && !origin.verified && options.recordUnverifiedWrite) options.recordUnverifiedWrite(owner.eventId, owner.scriptId, "「" + method + "」不是在本事件回调的同步段内发出的（可能在 await 之后，或来自按钮、定时器），其失败按现有规则仍计入本事件：" + String(error && error.message || error).slice(0, 300));
                        return error;
                    });
                    receipts.add(receipt);
                }
                return promise;
	}
            function trackTask(promise, owner) {
                if (owner?.eventId) {
                    let receipts=eventReceipts.get(owner.eventId);
                    if(!receipts)eventReceipts.set(owner.eventId,receipts=new Set());
                    receipts.add(promise.then(()=>null,error=>error));
                }
                return promise;
            }
            async function drainEvent(eventId) {
                const receipts = eventReceipts.get(eventId);
                if (!receipts) return;
                let failure;
                try {
                    while (true) {
                        const batch = [...receipts];
                        for (const item of batch) receipts.delete(item);
                        const errors = await Promise.all(batch);
                        failure ||= errors.find(Boolean);
                        // A completed body reader queues its caller's Promise
                        // continuation. Let that microtask checkpoint finish so
                        // its Helper writes can join this same event ledger.
                        // This is a task boundary, not a millisecond grace period.
                        await new Promise(resolve => {
                            const channel = new MessageChannel();
                            channel.port1.onmessage = () => { channel.port1.close();channel.port2.close();resolve(); };
                            channel.port2.postMessage(null);
                        });
                        if (!receipts.size) break;
                    }
                    if (failure) throw failure;
                } finally { eventReceipts.delete(eventId); }
            }
	function requestContext() {
		if (!awaitingContext) post({ type: "dsh-tavern-helper-context-resync" });
		awaitingContext = true;
	}
	function receive(event) {
		const data = event && event.data;
		if (event.source !== parent || !data || data.token !== token) return;
		if (data.type === "dsh-tavern-helper-context") {
			const update = data.contextUpdate;
			if (!update) { onContext({ context: data.context || {} }); return; }
			const compact = update.version === 2 && options.compactHistory === 1 && update.kind === "snapshot" && update.sequence === 1;
			if ((!compact && update.version !== 1) || !Number.isSafeInteger(update.sequence) || update.sequence < 1) return requestContext();
			if (update.sequence <= contextSequence) return;
			if (compact && awaitingContext) return;
			if (update.kind !== "snapshot" && (awaitingContext || update.baseSequence !== contextSequence)) return requestContext();
			try { onContext({ contextUpdate: update }); }
			catch (error) {
				if (compact) requestContext();
				throw error;
			}
			contextSequence = update.sequence; awaitingContext = false;
			while (contextEvents.length) onEvent(contextEvents.shift());
			return;
		}
		if (data.type === "dsh-tavern-helper-event") {
			if (!awaitingContext) onEvent(data);
			else if (contextEvents.length < 64) contextEvents.push(data);
			else post({ type: "dsh-tavern-helper-event-complete", eventId: data.eventId, error: "脚本上下文同步积压，请重试", args: [] });
			return;
		}
		if (data.type !== "dsh-tavern-helper-response") return;
		const task = pending[data.requestId];
		if (!task) return;
		delete pending[data.requestId];
		if (data.ok) { onContext(data.result || {}, task.method); task.resolve(data.result); }
		else {
			const error = new Error(String(data.error || "Helper 调用失败"));
			error.dshTavernScriptId = task.owner.scriptId;
			error.dshTavernEventId = task.owner.eventId;
			error.dshTavernMethod = task.method;
			if (data.foregroundOnly === true) error.dshForegroundOnly = true;
			task.reject(error);
		}
	}
	options.listen(receive);
	return Object.freeze({ request: request, post: post, drainEvent: drainEvent, trackTask:trackTask, freezeForUnload:()=>{unloading=true;},isIdle:()=>!awaitingContext&&!contextEvents.length&&!Object.keys(pending).length&&!eventReceipts.size });
}
