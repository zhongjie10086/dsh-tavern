        // Bounded, value-free timings shared by every card's initialization.
        function createTavernInitializationTiming(options = {}) {
            const now = options.now || Date.now;
            const schedule = options.schedule || setTimeout;
            const cancel = options.cancel || clearTimeout;
            const report = options.report || function () {};
            const startedAt = now(), groups = new Map(), active = new Map();
            let nextId = 0, timer = null, closed = false, dirty = false, dropped = 0;
            function snapshot() {
                const at = now();
                return { elapsedMs: Math.max(0, at - startedAt), dropped,
                    entries: Array.from(groups.values()).map(function (row) {
                        const starts = Array.from(active.values()).filter(item => item.key === row.key).map(item => item.at);
                        const { key, ...value } = row;
                        return { ...value, pending: starts.length, oldestPendingMs: starts.length ? Math.max(0, at - Math.min(...starts)) : 0 };
                    }) };
            }
            function flush() {
                timer = null;
                if (dirty || active.size) { dirty = false; try { report(snapshot()); } catch (_) {} }
                if (closed) return;
                if (now() - startedAt >= 180000) { closed = true; return; }
                if (active.size || dirty) arm();
            }
            function arm() { timer = schedule(flush, 5000); if (timer && typeof timer.unref === "function") timer.unref(); }
            async function wait(stage, promise, scriptId = '') {
                if (closed) return await promise;
                const key = stage + '\n' + scriptId;
                if (!groups.has(key)) {
                    if (groups.size >= 32) { dropped++; return await promise; }
                    groups.set(key, { key, stage, scriptId, count: 0, failures: 0, totalMs: 0, maxMs: 0 });
                }
                const row = groups.get(key), id = ++nextId, at = now();
                active.set(id, { key, at }); dirty = true;
                if (!timer) arm();
                try { return await promise; }
                catch (error) { row.failures++; throw error; }
                finally {
                    const duration = Math.max(0, now() - at);
                    active.delete(id); row.count++; row.totalMs += duration; row.maxMs = Math.max(row.maxMs, duration); dirty = true;
                    if (!closed && !timer) arm();
                }
            }
            function dispose() { if (timer) cancel(timer); timer = null; closed = true; flush(); }
            return { wait, snapshot, dispose };
        }

		function tavernHelperScriptBootstrap(metadata, initialContext, modules) {
            const initializationTiming = modules.createInitializationTiming({ report: function (timings) { parent.postMessage({ type: "dsh-tavern-mvu-load-diagnostic", token: metadata.token, diagnostic: { phase: "initialization-timing", timings: timings } }, "*"); } });
            window.__dshTavernInitializationTiming = initializationTiming;
            window.addEventListener("pagehide", initializationTiming.dispose, { once: true });
			try { void window.localStorage; }
			catch (_) {
				let values = Object.create(null);
				let keys = [];
				const storage = {
					getItem: function (key) { key = String(key); return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; },
					setItem: function (key, value) { key = String(key); if (!Object.prototype.hasOwnProperty.call(values, key)) keys.push(key); values[key] = String(value); },
					removeItem: function (key) { key = String(key); if (!Object.prototype.hasOwnProperty.call(values, key)) return; delete values[key]; keys.splice(keys.indexOf(key), 1); },
					clear: function () { values = Object.create(null); keys = []; },
					key: function (index) { return index >= 0 && index < keys.length ? keys[index] : null; }
				};
				Object.defineProperty(storage, "length", { get: function () { return keys.length; } });
				try { Object.defineProperty(window, "localStorage", { configurable: true, value: storage }); } catch (_) {}
			}
			let state = initialContext && typeof initialContext === "object" ? initialContext : {};
			const token = String(metadata.token || "");
			window.__dshTavernArtifactOwner=token;
            // Z96: a trusted card's opening reaches this frame's Mvu through the host facade, whose
            // waitGlobalInitialized("Mvu") holds until this view has MVU's initial variables.
            const mvuOpeningWaiters = [];
            function releaseMvuOpening() { if (mvuOpeningWaiters.length && modules.mvuOpeningReady(state)) mvuOpeningWaiters.splice(0).forEach(function (resolve) { resolve(); }); }
            window.__dshTavernMvuOpening = Object.freeze({
                ready: function () { return modules.mvuOpeningReady(state); },
                wait: function () { return modules.mvuOpeningReady(state) ? Promise.resolve() : new Promise(function (resolve) { mvuOpeningWaiters.push(resolve); }); }
            });
			const officialMvuEnabled = metadata.officialMvu === true;
			const mvuCoreId = metadata.mvuCoreId || "__dsh_official_mvu__";
            if(window.document?.head){const syncingStyle=window.document.createElement('style');syncingStyle.textContent='body[inert]::after{content:"正在同步聊天数据…";position:fixed;right:12px;top:12px;z-index:2147483647;padding:8px 12px;border-radius:8px;background:#242830;color:#eee;font:12px sans-serif;pointer-events:none}';window.document.head.appendChild(syncingStyle);}
			let lorebookSettings = { selected_global_lorebooks: [] };
			const scriptList = (Array.isArray(metadata.scripts) ? metadata.scripts : [metadata]).map(function (script) {
				return {
					id: String(script && script.id || ""),
					name: String(script && script.name || script && script.id || ""),
					info: String(script && script.info || ""),requiresNativePresetApi:script.requiresNativePresetApi===true,requiresPresetApi:script.requiresPresetApi===true||/\b(getPreset|getPresetNames|replacePreset|createOrReplacePreset|updatePresetWith|getLoadedPresetName|loadPreset)\b/.test(script.content||""),
					buttons: Array.isArray(script && script.buttons) ? script.buttons : [],
					ready: false,
					failed: false
				};
			}).filter(function (script) { return script.id !== ""; });
			const scriptsById = Object.create(null);
			for (const script of scriptList) scriptsById[script.id] = script;
			let currentScriptId = scriptList[0] ? scriptList[0].id : "";
			let activeHostEventId = "", activeHostEventName = "", activeMvuMessage = null;
            let completedMvuWriter = null;
            const unloadFetch=metadata.spUnload&&typeof window.fetch==="function"?window.fetch.bind(window):null;

			let hostEventTail = Promise.resolve();
			let facade, databaseBridge, scriptLibraryBridge, scriptStorageBridge, audioBridge,presetBridge,nativePresetBridge;
            function helperContextIsCurrent(incoming) {
                return !incoming || ((!incoming.chatId || !state.chatId || incoming.chatId === state.chatId)
                    && Number(incoming.lifecycleRevision || 0) >= Number(state.lifecycleRevision || 0)
                    && (incoming.stateRevision === undefined || state.stateRevision === undefined || Number(incoming.stateRevision) >= Number(state.stateRevision)));
            }
            const liveWriterEvents = new Set();
            const writers = modules.createWriterContext(window, () => Number(state.lifecycleRevision) || 0,
                stack => { const id = errorScriptId({stack}); return scriptsById[id] ? id : ""; }, eventId => liveWriterEvents.has(eventId));
            function writerOrigin() {
                const owner = writers.current();
                return owner ? { ...owner, verified: true } : { eventId: activeHostEventId, verified: false };
            }
            function recordUnverifiedWrite(eventId, scriptId, message) { parent.postMessage({ type: "dsh-tavern-helper-diagnostic", token: token, level: "warn", eventId: eventId, scriptId: scriptId, message: "写入归属无法核验（R8 Z59，只记录）：" + message }, "*"); }
			const transport = modules.createTransport({ allowUnloadDrain:()=>activeHostEventName==="DSH_SP_DRAIN",parent: parent, token: token, copy: copy, writer: writerOrigin, recordUnverifiedWrite: recordUnverifiedWrite,
                compactHistory: metadata.compactHistory,
				identity: function () { return writers.current() || { eventId: activeHostEventId, scriptId: currentScript().id, lifecycleRevision: Number(state.lifecycleRevision) || 0 }; },
				listen: function (receive) { addEventListener("message", receive); },
				onContext: function (result, method) {
					if (result.contextUpdate) state = modules.applyContextUpdate(state, result.contextUpdate);
					const incoming = result.context;
					// An old RPC reply must not restore a context that the host has left.
					if (method && !helperContextIsCurrent(incoming)) { releaseMvuOpening(); return; }
					if (incoming) state = Object.assign({}, state, copy(incoming));
					releaseMvuOpening();
                    if(audioBridge&&(result.helperAudio||incoming?.helperAudio||result.contextUpdate&&state.helperAudio))audioBridge.sync(result.helperAudio||incoming?.helperAudio||state.helperAudio);
                    if (result.database) state.database = result.database;
                    if (databaseBridge && state.database) databaseBridge.sync(state.database);
                    // Persistence-only drain cannot admit auxiliary preset reads in
                    // its quarantined realm. Keep their revision stamps unchanged;
                    // the next ordinary context update will refresh both catalogs.
                    if(activeHostEventName!=="DSH_SP_DRAIN"){if(presetBridge)presetBridge.sync();if(nativePresetBridge)nativePresetBridge.sync();}
					if (result.worldbook) state.worldbook = copy(result.worldbook);
                    for(const name of ["globalVariables","presetVariables","characterVariables","extensionSettings"])if(result[name])state[name]=copy(result[name]);
					// Chat-data saves acknowledge their own submitted snapshot separately.
					if ((incoming || result.contextUpdate) && facade && method !== "saveTavernChatData") facade.sync(state);
                    window.__dshSyncStModules?.();
                    window.__dshSyncStDom?.();
                    window.__dshSyncGithubExtension?.();
				},
				onEvent: function (data) {
					diagnosticCount = 0;
					const suppliedArgs = copy(data.args || []);
					const run = async function () {
						const previousEventId = activeHostEventId,previousEventName=activeHostEventName,previousMvuMessage=activeMvuMessage;
                        const eventBody=window.document&&window.document.body, previousInert=eventBody&&eventBody.inert;
                        // Visible SP listeners may await a foreground turn; their real stop UI
                        // must remain usable. Hydration and retirement still lock the realm,
                        // and other extensions retain their existing event synchronization.
                        const lockEventBody=window.__dshOriginalExtensionState?.id!=="sp-database"||metadata.background===true&&metadata.persistentOwner!==true||data.name==="CHAT_CHANGED"||data.name==="DSH_SP_DRAIN";
                        if(eventBody&&lockEventBody)eventBody.inert=true;
						activeHostEventId = String(data.eventId || "");liveWriterEvents.add(activeHostEventId);activeHostEventName=String(data.name||"");
                        activeMvuMessage=data.mvuMessage || null;
                        const mvuWriter = activeMvuMessage && activeHostEventId.startsWith("mvu:") && data.onlyScriptIds?.length === 1
                            ? { eventId: activeHostEventId, scriptId: data.onlyScriptIds[0], lifecycleRevision: Number(state.lifecycleRevision) || 0 } : null;
                        let finishOriginalHydration,originalHydrationError,awaitOriginalStartup=false;
						try {
                            if(data.name === "CHAT_CHANGED" && window.__dshOriginalExtensionState?.id === "sp-database")finishOriginalHydration=window.__dshBeginOriginalDatabaseHydration?.();
							if (data.name === "mag_variable_update_ended" && suppliedArgs.length === 0) {
								const option = { type: "message", message_id: currentId() };
								const variables = getVariables(option);
								const before = JSON.stringify(variables);
								await events.emitHost(data.eventId, data.name, [variables], data.excludedScriptIds, data.onlyScriptIds);
								if (JSON.stringify(variables) !== before) {
									localReplace(variables, option);
									await call("updateTavernHelperVariables", { option: option, variables: variables });
								}
								return [variables];
							}
							await events.emitHost(data.eventId, data.name, suppliedArgs, data.excludedScriptIds, data.onlyScriptIds);
							// SP schedules its CHAT_CHANGED hydration after returning from its
							// listener. Complete the original's public persisted-data refresh
							// before acknowledging initialization and claiming the next event.
							if (data.name === "CHAT_CHANGED" && window.__dshOriginalExtensionState?.id === "sp-database") {
								const original = window.AutoCardUpdaterAPI;
								if (typeof original?.refreshDataAndWorldbook !== "function") throw new Error("SP 原包缺少聊天数据刷新接口，当前仅可查看缓存。");
                                // Only after all CHAT_CHANGED listeners have completed reset and
                                // preset loading may the owner release the first delayed writer.
                                const startupRefreshArgs = finishOriginalHydration?.releaseStartup?.() ?? [];
                                if (await original.refreshDataAndWorldbook(...startupRefreshArgs) !== true) throw Object.assign(new Error("SP 原包聊天数据初始化未完成，当前仅可查看缓存。"), { code: "DSH_TAVERN_SP_INITIALIZING" });
                                // Keep subscriptions and companion startup parallel. Only the
                                // final initialization receipt waits for SP's finite startup
                                // restore, never for this event or the global work ledger.
                                if(typeof original.__dshAwaitStartupReady === "function") {
                                    awaitOriginalStartup=true;
                                    await original.__dshAwaitStartupReady();
                                }
							}
							return suppliedArgs;
						} catch(error) { originalHydrationError=error;throw error; } finally {
                            try {
                                if(finishOriginalHydration)await finishOriginalHydration(originalHydrationError);
                                const retry=data.name==="DSH_SP_DRAIN"&&suppliedArgs[0]?.retry===true;
                                const recoveryToken=retry&&String(suppliedArgs[0]?.recoveryToken||'');
                                // This capability is captured by these persistence calls only.
                                // Old callbacks still call the ordinary facade/transport closure.
                                const owner=recoveryToken?Object.freeze({scriptId:'extension-sp-database',eventId:String(data.eventId||''),lifecycleRevision:Number(state.lifecycleRevision)||0,spRecoveryToken:recoveryToken}):undefined;
                                const recoveryCall=owner?((method,args)=>call(method,args,owner)):undefined;
                                // A background instance is released right after its event and an
                                // explicit drain precedes a release: both finish the original's
                                // deferred work and prove its persistence, or fail. A visible page
                                // stays alive: a table fill must not hold the next send, and a
                                // failed save is reported and retried instead of failing the event.
                                const releasing=metadata.background===true&&metadata.persistentOwner!==true||data.name==="DSH_SP_DRAIN";
                                const persistOriginal=async function(){
                                    if(retry)await facade?.retry(recoveryCall);
                                    if(!data.reentrantParentId)await window.__dshFlushOriginalDatabase?.({retry,recoveryCall,awaitOriginalWork:releasing});
                                    // Only the frame hosting the original package owes its chat-data and
                                    // settings saves to this event; elsewhere a save reports its own failure.
                                    if(window.__dshOriginalExtensionState)await facade?.flush(recoveryCall);
                                };
                                if(releasing||awaitOriginalStartup)await persistOriginal();
                                else await persistOriginal().catch(function(error){console.error(error);});
                                await transport.drainEvent(String(data.eventId||''));
                            }
                            catch(error) { if(!finishOriginalHydration||!originalHydrationError)throw error;console.error(error); }
                            finally { if (mvuWriter) completedMvuWriter = mvuWriter;
                                liveWriterEvents.delete(String(data.eventId || ""));activeHostEventId = previousEventId;activeHostEventName=previousEventName;activeMvuMessage=previousMvuMessage; if(eventBody&&lockEventBody)eventBody.inert=previousInert; }
                        }
					};
					// A listener may await a different event emitted by a companion. Only
					// the host-authenticated descendant of our active event may reenter.
					const reentrant = data.reentrantParentId && data.reentrantParentId === activeHostEventId;
					const task = reentrant ? run() : hostEventTail.catch(function () {}).then(run);
					if (!reentrant) hostEventTail = task;
					task.then(function (args) {
						if (data.eventId) parent.postMessage({ type: "dsh-tavern-helper-event-complete", token: token, eventId: data.eventId, args: copy(args || []) }, "*");
					}).catch(function (error) {
						console.error(error);
						if (data.eventId) parent.postMessage({ type: "dsh-tavern-helper-event-complete", token: token, eventId: data.eventId, scriptId: String(error && error.dshTavernScriptId || ""), error: String(error && error.message || error), ...(error?.code === "DSH_TAVERN_SP_INITIALIZING" ? { errorCode: error.code } : {}), args: suppliedArgs }, "*");
					});
				}
			});
			const call = function (method, args, owner) {
                const stage = { getTavernHelperWorldbook: "worldbook-read", loadTavernWorldInfo: "worldbook-read", updateTavernHelperPrompts: "prompt-write", updateTavernHelperMessages: "message-write", updateTavernHelperVariables: "variable-write" }[method];
                // A delayed settlement save cannot acquire ordinary write authority merely
                // because its handler returned or the committed opening context was refreshed.
                const storyWrite = method === "updateTavernHelperMessages" || method === "updateTavernHelperVariables" &&
                    (!args?.option?.type || ["message", "chat"].includes(args.option.type));
                const late = !owner && !writerOrigin().eventId && storyWrite && completedMvuWriter?.scriptId === currentScript().id;
                const pending = transport.request(method, args, late ? completedMvuWriter : owner, !late);
                return stage ? initializationTiming.wait(stage, pending, currentScript().id) : pending;
            };
			// Persistence receipts belong to the script that issued the write. A
			// different script's event must not drain this entire shared sandbox.
			const promptWritesByScript = new Map();
			function promptWriteState(scriptId) {
				if (!promptWritesByScript.has(scriptId)) promptWritesByScript.set(scriptId, { pending: new Set(), failures: new Map() });
				return promptWritesByScript.get(scriptId);
			}
			const pendingPromptOperations = new Map();
			function writePrompts(operation) {
				const owner = currentScript();
				const writes = promptWriteState(owner.id);
				const ids = operation.kind === "inject" ? operation.prompts.map(function (prompt) { return prompt && prompt.id; }) : operation.ids;
				const signature = JSON.stringify([owner.id, activeHostEventId, state.lifecycleRevision, operation]);
				const previous = ids.length ? pendingPromptOperations.get(ids[0]) : null;
				// Share only an identical in-flight, non-once operation. Any intervening
				// operation touching these IDs breaks sharing, so remove/reinsert order survives.
				if (!operation.once && previous && previous.signature === signature
					&& ids.every(function (id) { return pendingPromptOperations.get(id) === previous; })) return;
				for (const id of ids) pendingPromptOperations.delete(id);
				const task = call("updateTavernHelperPrompts", { operation: operation }).then(function (result) {
					if (result && result.stale) throw new Error("聊天已变化，提示词未保存");
				});
				const entry = { signature: signature };
				if (!operation.once) for (const id of ids) pendingPromptOperations.set(id, entry);
				function release() { for (const id of ids) if (pendingPromptOperations.get(id) === entry) pendingPromptOperations.delete(id); }
				task.then(release, release);
				writes.pending.add(task);
				task.then(function () { writes.pending.delete(task); }, function (error) {
					writes.pending.delete(task);
					error.dshTavernScriptId = owner.id;
					writes.failures.set(task, error);
					console.error("人物卡脚本「" + (owner.name || owner.id) + "」提示词写入失败", error);
				});
			}
			async function drainPromptWrites(scriptId) {
				const writes = promptWritesByScript.get(scriptId);
				if (!writes) return;
				// Confirm writes issued by the time the callback returned, including
				// writes after its awaits. Later timer writes must not extend this fence.
				const receipts = Array.from(new Set([...writes.pending, ...writes.failures.keys()]));
				try { await Promise.all(receipts); }
				finally { for (const receipt of receipts) writes.failures.delete(receipt); }
			}
			window.injectPrompts = function (prompts, options) {
				if (!Array.isArray(prompts)) throw new TypeError("提示词必须是数组");
				if (prompts.some(function (prompt) { return prompt && prompt.filter !== undefined; })) throw new Error("DSH 暂不支持提示词 filter 回调");
				const ids = prompts.map(function (prompt) { return prompt.id; });
				writePrompts({ kind: "inject", prompts: copy(prompts), once: !!(options && options.once) });
				return { uninject: function () { window.uninjectPrompts(ids); } };
			};
			window.uninjectPrompts = function (ids) { writePrompts({ kind: "remove", ids: copy(ids) }); };

			const events = modules.createEvents({ currentScript: currentScript, withScript: withScript,
				reportSubscriptions: reportSubscriptions, post: transport.post, document: window.document, initializationTiming: initializationTiming,
				relay: metadata.relayEvents ? (name, args) => call('emitTavernHelperEvent', {name, args}) : undefined });
			function copy(value) {
				try { return structuredClone(value); }
				catch (_) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
			}
			function currentScript() { const sourceOwner = writers.current()?.scriptId || errorScriptId(new Error()); return scriptsById[sourceOwner] || scriptsById[currentScriptId] || scriptList[0] || { id: "", name: "", info: "", buttons: [] }; }
			async function withScript(scriptId, factory, hostEventId) {
                const ownerId = String(scriptId || currentScript().id);
                const eventId = hostEventId ?? writers.current()?.eventId ?? "";
                const owner = { scriptId: ownerId, eventId, lifecycleRevision: Number(state.lifecycleRevision) || 0 };
                const pending = writers.run(owner, factory);
                const result = await initializationTiming.wait("script-callback", pending, ownerId);
                await initializationTiming.wait("prompt-drain", drainPromptWrites(ownerId), ownerId);
                if (scriptLibraryBridge) await writers.run(owner, () => scriptLibraryBridge.flush(ownerId));
                if (scriptStorageBridge) await scriptStorageBridge.flush(ownerId);
                if (audioBridge) await audioBridge.flush(ownerId);
                return result;
			}
			function stringHash(value, seed) {
				if (typeof value !== "string") return 0;
				let h1 = 0xdeadbeef ^ (Number(seed) || 0), h2 = 0x41c6ce57 ^ (Number(seed) || 0);
				for (let index = 0; index < value.length; index += 1) {
					const code = value.charCodeAt(index);
					h1 = Math.imul(h1 ^ code, 2654435761);
					h2 = Math.imul(h2 ^ code, 1597334677);
				}
				h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
				h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
				return 4294967296 * (2097151 & h2) + (h1 >>> 0);
			}
			function buttonEvent(name, scriptId) { return String(scriptId || currentScript().id) + "_" + stringHash(String(name || "")); }
			function reportSubscriptions() {
				parent.postMessage({
					type: "dsh-tavern-helper-subscriptions",
					token: token,
					names: events.names(),
					ready: scriptList.every(function (script) { return script.ready || script.failed; }),
					scripts: scriptList.map(function (script) { return { id: script.id, names: events.subscriptionsFor(script.id), ready: script.ready, failed: script.failed, ...(script.failed && script.mvuPending ? { mvuPending: true } : {}) }; })
				}, "*");
			}
			function lastId() { return Math.max(-1, (state.messages || []).length - 1); }
			function normalizeId(value) {
				let id = Number(value);
				if (!Number.isFinite(id)) id = lastId();
				if (id < 0) id = (state.messages || []).length + id;
				return Math.max(0, Math.min(lastId(), id));
			}
			function currentId() { return lastId(); }
			function optionOf(option) {
				const value = option && typeof option === "object" ? copy(option) : { type: "chat" };
				if (!value.type) value.type = "chat";
                if(!["message","chat","script","global","character","preset","extension"].includes(value.type))throw new Error("变量作用域无效："+value.type);
                if(value.type === "extension" && !value.extension_id)throw new Error("扩展变量缺少 extension_id");
				if (value.type === "message") {
					if (value.message_id === undefined || value.message_id === null || value.message_id === "latest") value.message_id = currentId();
                    const count=(state.messages||[]).length,raw=Number(value.message_id),id=raw<0?count+raw:raw;if(!Number.isInteger(id)||id<0||id>=count)throw new Error("消息楼层不存在："+value.message_id);value.message_id=id;
				} else if (value.type === "script" && !value.script_id) value.script_id = currentScript().id;
				return value;
			}
			function messagesFor(target, options) {
                const all=state.messages||[], settings=options||{};
                const range=String(target??-1).replace(/{{\s*lastMessageId\s*}}/gi,String(lastId()));
                const match=/^(-?[0-9]+)(?:-(-?[0-9]+))?$/.exec(range.trim());
                if(!match)throw new Error('消息范围无效: '+range);
                const bound=value=>Number(value)<0?all.length+Number(value):Number(value);
                const from=bound(match[1]),to=bound(match[2]??match[1]);
                return copy(all.slice(Math.max(0,Math.min(from,to)),Math.max(0,Math.max(from,to)+1)).filter(item=>
                    (!settings.role||settings.role==='all'||item.role===settings.role)
                    &&(!settings.hide_state||settings.hide_state==='all'||(settings.hide_state==='hidden')===Boolean(item.is_hidden)))
                    .map(item=>({...item,...(activeMvuMessage && item.message_id===activeMvuMessage.id && Number(item.swipe_id||0)===activeMvuMessage.swipe ? {message:activeMvuMessage.text,swipes:(item.swipes||[]).map((text,i)=>i===activeMvuMessage.swipe?activeMvuMessage.text:text)} : {}),name:item.name||'',is_hidden:Boolean(item.is_hidden),data:item.variables||{},extra:item.extra||{},swipes_info:item.swipes_info||[]})));
            }
            // The shipped MVU bundle publishes an activity flag using ST's global
            // variable API. Keep this transient flag within its own runtime.
            function publishMvuActivity(value) {
                state.mvuExtraAnalysis=value;
                return call('setTavernMvuActivity',{value}).then(result=>{state.mvuExtraAnalysis=result.mvuExtraAnalysis;state.globalVariables={...state.globalVariables,extra_analysis:result.mvuExtraAnalysis};return getVariables({type:'global'});});
            }
			function getVariables(option) {
				const resolved = optionOf(option);
				if (resolved.type === "global") return copy({...state.globalVariables,...(typeof state.mvuExtraAnalysis === 'boolean' ? {extra_analysis:state.mvuExtraAnalysis} : {})});
                if (resolved.type === "preset") return copy(state.presetVariables || {});
                if (resolved.type === "extension") return copy(state.extensionSettings?.[resolved.extension_id] || {});
				if (resolved.type === "character") return copy(state.characterVariables || {});
				if (resolved.type === "chat") return copy(state.chatVariables || {});
				if (resolved.type === "script") return copy(state.scriptVariables && state.scriptVariables[resolved.script_id] || {});
				const message = (state.messages || [])[normalizeId(resolved.message_id)];
				return copy(message && message.variables && typeof message.variables === "object" ? message.variables : {});
			}
			function localReplace(variables, option) {
				const resolved = optionOf(option);
				if (resolved.type === "global") state.globalVariables = copy(variables);
                else if(resolved.type === "preset")state.presetVariables=copy(variables);
                else if(resolved.type === "extension"){state.extensionSettings=state.extensionSettings||{};Object.defineProperty(state.extensionSettings,resolved.extension_id,{value:copy(variables),enumerable:true,configurable:true,writable:true});}
				else if (resolved.type === "character") state.characterVariables = copy(variables);
				else if (resolved.type === "chat") state.chatVariables = copy(variables);
				else if (resolved.type === "script") {
					if (!state.scriptVariables || typeof state.scriptVariables !== "object") state.scriptVariables = {};
					state.scriptVariables[resolved.script_id] = copy(variables);
				} else {
					const message = (state.messages || [])[normalizeId(resolved.message_id)];
					if (message) {
						message.variables = copy(variables);
						if (Array.isArray(message.swipes_data)) message.swipes_data[message.swipe_id || 0] = copy(variables);
					}
				}
				return resolved;
			}
			function localSetMessages(patches) {
				(patches || []).forEach(function (patch) {
					const message = (state.messages || [])[normalizeId(patch.message_id)];
					if (!message) return;
					if (patch.swipe_id !== undefined) {
						message.swipe_id = Math.max(0, Math.min((message.swipes || []).length - 1, Number(patch.swipe_id) || 0));
						message.message = (message.swipes || [])[message.swipe_id] || message.message;
						message.mes = message.message;
					}
					if (patch.message !== undefined) {
						message.message = String(patch.message);
						message.mes = message.message;
						if (Array.isArray(message.swipes)) message.swipes[message.swipe_id || 0] = message.message;
					}
					if (patch.data !== undefined) {
						message.variables = copy(patch.data || {});
						if (Array.isArray(message.swipes_data)) message.swipes_data[message.swipe_id || 0] = copy(patch.data || {});
					}
					if (patch.swipes_data !== undefined) {
						message.swipes_data = copy(Array.isArray(patch.swipes_data) ? patch.swipes_data : []);
						message.variables = copy(message.swipes_data[message.swipe_id || 0] || {});
					}
				});
			}

			function regexGroups() {
				if (!state.regexScripts || typeof state.regexScripts !== "object") state.regexScripts = { global: [], character: [] };
				if (!Array.isArray(state.regexScripts.global)) state.regexScripts.global = [];
				if (!Array.isArray(state.regexScripts.character)) state.regexScripts.character = [];
                if (!Array.isArray(state.regexScripts.preset)) state.regexScripts.preset = [];
				return state.regexScripts;
			}
			function helperRegex(script, scope) {
				const placements = Array.isArray(script.placement) ? script.placement.map(Number) : [];
				return {
					id: String(script.id || ""), script_name: String(script.name || script.scriptName || ""), enabled: script.enabled !== false,
					find_regex: String(script.findRegex || ""), trim_strings: copy(Array.isArray(script.trimStrings) ? script.trimStrings : []), replace_string: String(script.replaceString || ""),
					source: { user_input: placements.includes(1), ai_output: placements.includes(2), slash_command: placements.includes(3), world_info: placements.includes(5), reasoning: placements.includes(6) },
					destination: { display: script.markdownOnly === true, prompt: script.promptOnly === true }, run_on_edit: script.runOnEdit === true,
					min_depth: script.minDepth == null ? null : Number(script.minDepth), max_depth: script.maxDepth == null ? null : Number(script.maxDepth), scope: scope
				};
			}
			function internalRegex(regex) {
				const source = regex && regex.source || {}, destination = regex && regex.destination || {};
				return {
					id: String(regex && regex.id || ""), name: String(regex && (regex.script_name || regex.scriptName) || ""), enabled: !regex || (Object.prototype.hasOwnProperty.call(regex, "enabled") ? regex.enabled !== false : regex.disabled !== true),
					findRegex: String(regex && (regex.find_regex || regex.findRegex) || ""), trimStrings: copy(regex && (regex.trim_strings || regex.trimStrings) || []), replaceString: String(regex && (regex.replace_string || regex.replaceString) || ""),
					placement: Array.isArray(regex && regex.placement) ? copy(regex.placement) : [source.user_input && 1, source.ai_output && 2, source.slash_command && 3, source.world_info && 5, source.reasoning && 6].filter(Boolean),
					markdownOnly: regex && regex.markdownOnly === true || destination.display === true, promptOnly: regex && regex.promptOnly === true || destination.prompt === true, runOnEdit: regex && (regex.runOnEdit === true || regex.run_on_edit === true),
					substituteRegex: 0, minDepth: regex && (regex.min_depth ?? regex.minDepth) == null ? null : Number(regex.min_depth ?? regex.minDepth), maxDepth: regex && (regex.max_depth ?? regex.maxDepth) == null ? null : Number(regex.max_depth ?? regex.maxDepth)
				};
			}
			function rawRegex(script) {
				return {
					id: String(script.id || ""), scriptName: String(script.name || ""), disabled: script.enabled === false,
					findRegex: String(script.findRegex || ""), trimStrings: copy(script.trimStrings || []), replaceString: String(script.replaceString || ""),
					placement: copy(script.placement || []), markdownOnly: script.markdownOnly === true, promptOnly: script.promptOnly === true,
					runOnEdit: script.runOnEdit === true, substituteRegex: script.substituteRegex == null ? 0 : script.substituteRegex,
					minDepth: script.minDepth == null ? null : script.minDepth, maxDepth: script.maxDepth == null ? null : script.maxDepth
				};
			}

			// ST-Prompt-Template is shipped with the product. Other extension identities
            // are projected by the host according to this script's resource grants.
            window.isInstalledExtension = function (id) {
                return typeof id === 'string' && id !== '' && (id === 'ST-Prompt-Template' ||
                    Object.values(state.installedFrontendExtensions || {}).includes(id));
            };
            window.getScriptId = function () { return currentScript().id; };
			window.getScriptName = function () { return currentScript().name; };
			window.getScriptInfo = function () { return currentScript().info; };
			window.replaceScriptInfo = function (value) { currentScript().info = String(value || ""); };
			window.getScriptButtons = function () { return copy(currentScript().buttons); };
			window.replaceScriptButtons = function (buttons) { currentScript().buttons = copy(Array.isArray(buttons) ? buttons : []); };
			window.updateScriptButtonsWith = async function (updater) { const next = await updater(copy(currentScript().buttons)); window.replaceScriptButtons(next); return copy(currentScript().buttons); };
			window.appendInexistentScriptButtons = function (buttons) {
				const next = copy(currentScript().buttons);
				for (const button of Array.isArray(buttons) ? buttons : []) if (!next.some(function (item) { return item && item.name === button.name; })) next.push(copy(button));
				window.replaceScriptButtons(next);
				return copy(next);
			};
			window.getButtonEvent = buttonEvent;
			window.getCurrentCharacterId = function () { const c=state.character;return c ? String(c.avatar || c.path || '').split(/[\\/]/).at(-1) || null : null; };
			window.getCharData = function () { const character = copy(state.character || null); if (character && !character.avatar) character.avatar = String(character.path || ""); return character; };
			window.getCurrentCharacterName = function () { return String(state.characterName || state.character && state.character.name || ""); };
			window.getCurrentMessageId = function () { throw new Error('getCurrentMessageId 只能在聊天楼层 iframe 中使用'); };
			window.getLastMessageId = lastId;
			window.getChatMessages = messagesFor;
			window.getTavernRegexes = function (option) {
				const groups = regexGroups(), resolved = option && typeof option === "object" ? option : {};
				let items = [];
				if (resolved.type) {
					if (!Object.prototype.hasOwnProperty.call(groups, resolved.type)) throw new Error("不支持的酒馆正则类型: " + resolved.type);
					items = groups[resolved.type].map(function (script) { return helperRegex(script); });
				} else {
					const scope = resolved.scope || "all", enabled = resolved.enable_state || "all";
					if (!["all", "global", "character"].includes(scope)) throw new Error("无效的酒馆正则 scope: " + scope);
					if (!["all", "enabled", "disabled"].includes(enabled)) throw new Error("无效的酒馆正则 enable_state: " + enabled);
					if (scope === "all" || scope === "global") items.push.apply(items, groups.global.map(function (script) { return helperRegex(script, "global"); }));
					if (scope === "all" || scope === "character") items.push.apply(items, groups.character.map(function (script) { return helperRegex(script, "character"); }));
					if (enabled !== "all") items = items.filter(function (script) { return script.enabled === (enabled === "enabled"); });
				}
				return copy(items);
			};
			window.getVariables = getVariables;
            window.getAllVariables = function () {return Object.assign({},getVariables({type:'global'}),copy(state.characterVariables||{}),getVariables({type:'script'}),copy(state.chatVariables||{}));};
            function saveVariableChange(next, resolved, before, mutationMode, optimistic) {
                if (officialMvuEnabled && currentScript().id === mvuCoreId && resolved.type === 'global' && typeof next.extra_analysis === 'boolean') {
                    const remaining = value => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'extra_analysis'));
                    if (JSON.stringify(remaining(next)) === JSON.stringify(remaining(before))) return publishMvuActivity(next.extra_analysis);
                }
                if (optimistic) localReplace(next, resolved);
                return call("updateTavernHelperVariables", {option:resolved,variables:next,expectedVariables:before,mutationMode}).then(result=>{
                    if(result?.stale)throw new Error("聊天已变化，变量未保存");
                    if(helperContextIsCurrent(result?.context))localReplace(result?.variables ?? next, resolved);
                    return result;
                }).catch(error=>{if(optimistic && JSON.stringify(getVariables(resolved))===JSON.stringify(next))localReplace(before,resolved);throw error;});
            }
			window.replaceVariables = function (variables, option) {
				const resolved=optionOf(option),before=getVariables(resolved),next=copy(variables||{});
                return saveVariableChange(next,resolved,before,'replace',true);
			};
			window.insertOrAssignVariables = function (variables, option) {
				const resolved = optionOf(option);
                if (officialMvuEnabled && currentScript().id === mvuCoreId && resolved.type === 'global' && variables && Object.keys(variables).length === 1 && typeof variables.extra_analysis === 'boolean') {
                    return publishMvuActivity(variables.extra_analysis);
                }
				const current = getVariables(resolved);
				const next = window._.mergeWith({}, current, copy(variables || {}), function (_left, right) {
					return Array.isArray(right) ? right : undefined;
				});
				return saveVariableChange(copy(next),resolved,copy(current),'patch',false).then(function (result) {
					return copy(result?.variables ?? next);
				});
			};
			window.insertVariables = function (variables, option) {
				const resolved = optionOf(option);
				const current = getVariables(resolved);
                if (officialMvuEnabled && currentScript().id === mvuCoreId && resolved.type === 'global' && variables && Object.keys(variables).length === 1 && typeof variables.extra_analysis === 'boolean') {
                    return publishMvuActivity(typeof current.extra_analysis === 'boolean' ? current.extra_analysis : variables.extra_analysis);
                }
				const next = window._.mergeWith({}, copy(variables || {}), current, function (_left, right) {
					return Array.isArray(right) ? right : undefined;
				});
				return saveVariableChange(copy(next),resolved,copy(current),'patch',false).then(function (result) {
					return copy(result?.variables ?? next);
				});
			};
            window.updateVariablesWith = async function (updater,option) {
                if(typeof updater!=='function')throw new TypeError('变量更新器必须是函数');
                const resolved=optionOf(option),before=getVariables(resolved),draft=copy(before),result=await updater(draft),next=copy(result===undefined?draft:result);
                const saved=await saveVariableChange(next,resolved,before,'patch',true);return copy(saved?.variables ?? next);
            };
            window.deleteVariable = async function(path,option) {
                const resolved=optionOf(option),before=getVariables(resolved),next=copy(before),keys=Array.isArray(path)?path:String(path).replace(/\[(?:"([^"\]]*)"|'([^'\]]*)'|([^\]]+))\]/g,(_m,a,b,c)=>'.'+(a??b??c)).split('.');
                if(officialMvuEnabled && currentScript().id === mvuCoreId && resolved.type === 'global' && keys.length === 1 && keys[0] === 'extra_analysis') {await publishMvuActivity(false);return {variables:getVariables(resolved),delete_occurred:true};}
                let target=next;for(const key of keys.slice(0,-1))target=target?.[key];const existed=Boolean(target&&Object.prototype.hasOwnProperty.call(target,keys.at(-1)));window._.unset(next,path);const saved=existed?await saveVariableChange(next,resolved,before,'patch',true):null;return {variables:copy(saved?.variables ?? next),delete_occurred:existed};
            };
			function refreshOption(option) {
                const value=option?.refresh??'affected';
                if(!['none','affected','all'].includes(value))throw new Error('refresh 参数无效');
                return value;
            }
            async function refreshHistory(result,refresh,eventName) {
                if(result?.stale)throw new Error('聊天已变化，历史操作未保存');
                if(refresh==='none')return;
                if(refresh==='all'){await window.eventEmit('CHAT_CHANGED',state.chatId);return;}
                const ids=[...new Set((result?.targets||[]).map(target=>target.messageId))];
                for(const id of ids) {
                    if(eventName&&!state.serverEvents)await window.eventEmit(eventName,id);
                    const message=(state.messages||[])[id];
                    if(message)await window.eventEmit(message.role==='user'?'USER_MESSAGE_RENDERED':'CHARACTER_MESSAGE_RENDERED',id);
                }
            }
            window.setChatMessages = async function(patches,option) {
                const refresh=refreshOption(option),plain=copy(patches||[]);
                // The transport synchronizes context before this receipt resolves.
                // Release the facade barrier before refresh handlers can save.
                const result=await facade.historyUpdate(()=>call('updateTavernHelperMessages',{messages:plain}));
                await refreshHistory(result,refresh,'MESSAGE_UPDATED');
            };
            window.generateRaw = function(config){return call('generateTavernHelperRaw',{config:copy(config)}).then(result=>result.text);};
            window.createChatMessages = async function(messages,option) {
                const refresh=refreshOption(option);
                const result=await call('createTavernHelperMessages',{messages:copy(Array.isArray(messages)?messages:[]),option:copy(option&&typeof option==='object'?option:{})});
                await refreshHistory(result,refresh,null);
            };
            window.deleteChatMessages = async function(message_ids,option) {
                const refresh=refreshOption(option);
                const result=await call('mutateTavernHelperHistory',{operation:{kind:'delete',message_ids:copy(message_ids)}});
                await refreshHistory(result,refresh,'MESSAGE_DELETED');
            };
            window.rotateChatMessages = async function(begin,middle,end,option) {
                const refresh=refreshOption(option);
                const result=await call('mutateTavernHelperHistory',{operation:{kind:'rotate',begin,middle,end}});
                await refreshHistory(result,refresh,'MESSAGE_UPDATED');
            };
			window.getWorldbookNames = function () { return state.worldbook && state.worldbook.name ? [state.worldbook.name] : []; };
			window.getCharWorldbookNames = function () { return { primary: state.worldbook && state.worldbook.name || null, additional: [] }; };
            const worldbookTransfer = modules.createWorldbookTransfer({ call, scope: () => String(state.chatId) + ':' + String(state.lifecycleRevision) });
			window.getWorldbook = async function (name) { return freshWorldbook(name); };
			function legacyWorldbookEntry(entry, index) {
				const extra = entry.extra || {};
				return {
					uid: entry.uid, display_index: extra.displayIndex === undefined ? index : extra.displayIndex,
					comment: entry.name, enabled: entry.enabled, type: entry.strategy.type,
					position: entry.position.type === "at_depth" ? "at_depth_as_" + entry.position.role : entry.position.type,
					depth: entry.position.type === "at_depth" ? entry.position.depth : null, order: entry.position.order,
					probability: entry.probability, content: entry.content, keys: copy(entry.strategy.keys),
					logic: entry.strategy.keys_secondary.logic, filters: copy(entry.strategy.keys_secondary.keys), scan_depth: entry.strategy.scan_depth,
					case_sensitive: extra.caseSensitive == null ? "same_as_global" : extra.caseSensitive,
					match_whole_words: extra.matchWholeWords == null ? "same_as_global" : extra.matchWholeWords,
					group: extra.group || "", exclude_recursion: entry.recursion.prevent_incoming, prevent_recursion: entry.recursion.prevent_outgoing,
					delay_until_recursion: entry.recursion.delay_until === null ? false : entry.recursion.delay_until,
					sticky: entry.effect.sticky, cooldown: entry.effect.cooldown, delay: entry.effect.delay,
					use_group_scoring: "same_as_global", automation_id: null, group_prioritized: false, group_weight: 100
				};
			}
			function legacyWorldbookPatch(patch, original) {
				const next = copy(original || {});
				function set(path, value) {
					const parts = path.split("."); let target = next;
					for (const key of parts.slice(0, -1)) target = target[key] || (target[key] = {});
					target[parts[parts.length - 1]] = copy(value);
				}
				const mappings = { uid: "uid", comment: "name", enabled: "enabled", content: "content", probability: "probability", type: "strategy.type", keys: "strategy.keys", filters: "strategy.keys_secondary.keys", logic: "strategy.keys_secondary.logic", scan_depth: "strategy.scan_depth", order: "position.order", exclude_recursion: "recursion.prevent_incoming", prevent_recursion: "recursion.prevent_outgoing", sticky: "effect.sticky", cooldown: "effect.cooldown", delay: "effect.delay", group: "extra.group", display_index: "extra.displayIndex" };
				for (const key of Object.keys(mappings)) if (Object.prototype.hasOwnProperty.call(patch, key)) set(mappings[key], key === "type" && patch[key] === "keyword" ? "selective" : patch[key]);
				for (const pair of [["case_sensitive", "caseSensitive"], ["match_whole_words", "matchWholeWords"]]) if (Object.prototype.hasOwnProperty.call(patch, pair[0])) set("extra." + pair[1], patch[pair[0]] === "same_as_global" ? null : patch[pair[0]]);
				if (patch.depth !== undefined && patch.depth !== null) set("position.depth", patch.depth);
				if (patch.position !== undefined) {
					const match = /^at_depth_as_(system|user|assistant)$/.exec(patch.position);
					set("position.type", match ? "at_depth" : patch.position);
					if (match) set("position.role", match[1]);
				}
				if (patch.delay_until_recursion !== undefined) set("recursion.delay_until", patch.delay_until_recursion === false ? null : patch.delay_until_recursion === true ? 1 : patch.delay_until_recursion);
				const unsupported = { use_group_scoring: "same_as_global", automation_id: null, group_prioritized: false, group_weight: 100 };
				for (const key of Object.keys(unsupported)) if (patch[key] !== undefined && patch[key] !== unsupported[key]) throw new Error("当前兼容层尚未支持世界书字段: " + key);
				return next;
			}
			function worldbookPayload(entries) {
				if (!Array.isArray(entries)) throw new TypeError("世界书条目必须是数组");
				// Convert RegExp before crossing the JSON host boundary.
				return entries.map(function (value) {
					const entry = copy(value);
					if (value.strategy && Array.isArray(value.strategy.keys)) entry.strategy.keys = value.strategy.keys.map(String);
					if (value.strategy && value.strategy.keys_secondary && Array.isArray(value.strategy.keys_secondary.keys)) entry.strategy.keys_secondary.keys = value.strategy.keys_secondary.keys.map(String);
					return entry;
				});
			}
			const worldbookMutationTails=new Map();
            function queueWorldbookMutation(name,work){const key=String(name||'current'),task=(worldbookMutationTails.get(key)||Promise.resolve()).catch(()=>{}).then(work);worldbookMutationTails.set(key,task);task.finally(()=>{if(worldbookMutationTails.get(key)===task)worldbookMutationTails.delete(key)}).catch(()=>{});return task;}
            async function writeWorldbook(name, entries, expectedEntries, receipt = false) {
				const payload=worldbookPayload(entries);
                if(JSON.stringify(payload)===JSON.stringify(expectedEntries))return receipt?{entries:copy(payload),createdUids:[]}:copy(payload);
                const result = await worldbookTransfer.writeEntries(name, payload, expectedEntries);
				state.worldbook = copy(result.worldbook);
				return receipt ? {entries:copy(state.worldbook.entries || []),createdUids:copy(result.createdUids || [])} : copy(state.worldbook.entries || []);
			}
			async function freshWorldbook(name) {
				const result = await worldbookTransfer.read(name);
				state.worldbook = copy(result.worldbook);
				return copy(state.worldbook.entries || []);
			}
			window.replaceWorldbook = function (name, entries) {return queueWorldbookMutation(name,async()=>{const current=await freshWorldbook(name);await writeWorldbook(name,entries,current);});};
            window.updateWorldbookWith = function (name, updater) {return queueWorldbookMutation(name,async()=>{
                if(typeof updater!=="function")throw new TypeError("世界书更新器必须是函数");
                const current=await freshWorldbook(name),draft=copy(current),next=await updater(draft);
                return await writeWorldbook(name,next===undefined?draft:next,current);
            });};
            window.createWorldbookEntries = function (name, entries) {return queueWorldbookMutation(name,async()=>{
                const additions=worldbookPayload(entries).map(entry=>{delete entry.uid;return entry});
                const current=await freshWorldbook(name),saved=await writeWorldbook(name,current.concat(additions),current,true),created=new Set(saved.createdUids);
                return {worldbook:saved.entries,new_entries:saved.entries.filter(entry=>created.has(entry.uid))};
            });};
			window.deleteWorldbookEntries = async function (name, predicate) {
				if (typeof predicate !== "function") throw new TypeError("世界书删除条件必须是函数");
				const deleted = [];
				const worldbook = await window.updateWorldbookWith(name, function (current) {
					return current.filter(function (entry) { if (!predicate(copy(entry))) return true; deleted.push(copy(entry)); return false; });
				});
				return { worldbook: worldbook, deleted_entries: deleted };
			};
			window.getLorebookEntries = async function (name) { return (await window.getWorldbook(name)).map(legacyWorldbookEntry); };
			window.setLorebookEntries = async function (name, patches) {
				const worldbook = await window.updateWorldbookWith(name, function (entries) {
					const known = new Set(entries.map(function (entry) { return entry.uid; }));
					for (const patch of patches) if (!known.has(patch.uid)) throw new Error("世界书条目不存在: " + patch.uid);
					return entries.map(function (entry) { for (const patch of patches) if (patch.uid === entry.uid) entry = legacyWorldbookPatch(patch, entry); return entry; });
				});
				return worldbook.map(legacyWorldbookEntry);
			};
			window.createLorebookEntries = async function (name, entries) {
				const result = await window.createWorldbookEntries(name, entries.map(function (entry) { return legacyWorldbookPatch(entry); }));
				return { entries: result.worldbook.map(legacyWorldbookEntry), new_uids: result.new_entries.map(function (entry) { return entry.uid; }) };
			};
			window.deleteLorebookEntries = async function (name, uids) {
				const result = await window.deleteWorldbookEntries(name, function (entry) { return uids.includes(entry.uid); });
				return { entries: result.worldbook.map(legacyWorldbookEntry), delete_occurred: result.deleted_entries.length > 0 };
			};
			window.getLorebooks = window.getWorldbookNames;
			window.getCharLorebooks = async function () { return window.getCharWorldbookNames(); };
			window.getCurrentCharPrimaryLorebook = function () { return window.getCharWorldbookNames().primary; };
			window.getLorebookSettings = function () { return copy(lorebookSettings); };
			window.setLorebookSettings = function (settings) { lorebookSettings = Object.assign({}, lorebookSettings, copy(settings || {})); return copy(lorebookSettings); };
			window.eventOn = function (name, handler) { return events.listen(name, handler); };
			// Legacy Tavern Helper shorthand; resolve the button in its registering script.
			window.eventOnButton = function (name, handler) { window.eventOn(window.getButtonEvent(name), handler); };
			window.eventMakeFirst = function (name, handler) { return events.listen(name, handler, "first"); };
			window.eventMakeLast = function (name, handler) { return events.listen(name, handler, "last"); };
			window.eventOnce = function (name, handler) { return events.listen(name, handler, null, true); };
			window.eventOff = events.off;
			window.eventRemoveListener = window.eventOff;
            window.eventEmit = events.emit;
            window.eventEmitAndWait = events.emit;
            window.eventClearEvent = events.clearEvent;
            window.eventClearListener = events.clearListener;
            window.eventClearAll = events.clearAll;
			let resolveCompanionScriptsReady;
			window.__dshTavernCompanionScriptsReady = initializationTiming.wait("companion-barrier", new Promise(function (resolve) { resolveCompanionScriptsReady = resolve; }));
			window.__dshTavernResolveCompanionScriptsReady = function () {
				if (!resolveCompanionScriptsReady) return;
				const resolve = resolveCompanionScriptsReady;
				resolveCompanionScriptsReady = null;
				resolve();
			};
			if (metadata.relayEvents) addEventListener('message', event => {
				if (event.source === parent && event.data?.token === token && event.data.type === 'dsh-tavern-helper-companions-ready') window.__dshTavernResolveCompanionScriptsReady();
			});
			window.__dshTavernHelperSetCurrentScript = function (scriptId) { if (scriptsById[String(scriptId)]) currentScriptId = String(scriptId); };
			// jQuery defers $(fn) until after module evaluation. Capture ownership at
			// registration, before the loader advances to the next card script.
			if (window.jQuery && window.jQuery.fn && typeof window.jQuery.fn.ready === "function") {
				const originalReady = window.jQuery.fn.ready;
				window.jQuery.fn.ready = function (callback) {
					if (typeof callback !== "function") return originalReady.apply(this, arguments);
					const owner = currentScript().id;
					return originalReady.call(this, function () {
						const receiver = this, args = arguments;
						return withScript(owner, function () { return callback.apply(receiver, args); }).catch(function (error) {
							if (error && typeof error === "object" && !error.dshTavernScriptId) error.dshTavernScriptId = owner;
							throw error;
						});
					});
				};
			}
			window.__dshTavernCloseUi = function () { parent.postMessage({ type: "dsh-tavern-helper-ui-close", token: token }, "*"); };
            window.__dshTavernHelperSubscriptionsReady = function (scriptId) { const script = scriptsById[String(scriptId || currentScript().id)]; if (script) script.ready = true; reportSubscriptions(); };
			window.__dshTavernHelperSubscriptionsFailed = function (scriptId, error) {
				const script = scriptsById[String(scriptId || currentScript().id)];
				if (script) { script.failed = true; script.mvuPending = mvuDependency.dependencyPending(); }
				if (script && script.id === String(metadata.mvuCoreId || "")) mvuDependency.coreFailed(error);
				parent.postMessage({ type: "dsh-tavern-helper-script-runtime", token: token, scriptId: script && script.id || currentScript().id, level: "error", message: String(error && error.message || error || "人物卡脚本初始化失败"), moduleFailure: error && error.dshTavernModuleFailure || null }, "*");
				reportSubscriptions();
			};
            window.tavern_events = events.types;
            window.iframe_events = Object.freeze({MESSAGE_IFRAME_RENDER_STARTED:'message_iframe_render_started',MESSAGE_IFRAME_RENDER_ENDED:'message_iframe_render_ended',GENERATION_REQUESTED:'js_generation_requested',GENERATION_STARTED:'js_generation_started',STREAM_TOKEN_RECEIVED_FULLY:'js_stream_token_received_fully',STREAM_TOKEN_RECEIVED_INCREMENTALLY:'js_stream_token_received_incrementally',GENERATION_ENDED:'js_generation_ended'});
            window.__dshTavernStartCompanion = (factory,gate) => mvuDependency.start(factory,gate);
            const mvuDependency = modules.installMvuGlobalDependency({ window, parent, metadata, currentScript,
                enabled: state.mvuEnabled !== false, validate: modules.validateMvuRuntime,
                createDataBridge: function () { return {
                    events: { VARIABLE_INITIALIZED: "mag_variable_initialized", VARIABLE_UPDATE_STARTED: "mag_variable_update_started", COMMAND_PARSED: "mag_command_parsed", VARIABLE_UPDATE_ENDED: "mag_variable_update_ended", BEFORE_MESSAGE_UPDATE: "mag_before_message_update" },
                    getMvuData: function (option) { return getVariables(option); },
                    replaceMvuData: async function (value, option) { await window.updateVariablesWith(function () { return value; }, option); return copy(value); },
                    parseMessage: async function () { throw new Error("当前兼容层尚未开放脚本内手动 MVU 重算"); }
                }; }
            });
			// Emulated API family (see the partial compatibility contract in user-extensions.md).
            window.getTavernHelperVersion = () => '4.13.1';
            window.getFrontendVersion = window.getTavernHelperVersion;
            window.getTavernVersion = () => '1.19.0';
            window.placeholder_prompt_default_order = Object.freeze(['world_info_before','persona_description','char_description','char_personality','scenario','world_info_after','dialogue_examples','chat_history','user_input']);
            window.builtin_prompt_default_order = window.placeholder_prompt_default_order;
			window.substitudeMacros = function (value) {
				return String(value || "")
					.replace(/{{\s*user\s*}}/gi, String(state.playerName || "你"))
					.replace(/{{\s*char\s*}}/gi, String(state.characterName || "角色"));
			};
			facade = modules.installFacade({ localEvents:events, createWorldbookTransfer:modules.createWorldbookTransfer, token:token,installSpHostGeneration:modules.installSpHostGeneration,installCompatibility: modules.installCompatibility, currentScript: currentScript, post: transport.post, createChatData: config => modules.createChatData({...config, mvuMessage: () => activeMvuMessage && currentScript().id === mvuCoreId ? activeMvuMessage : null}), window: window, copy: copy, request: call, context: function () { return state; },
                generationOwner:()=>({scriptId:currentScript().id,lifecycleRevision:Number(state.lifecycleRevision)||0,eventId:writerOrigin().eventId}),trackGeneration:transport.trackTask,
				retrieveDisplayed:metadata.trustedResource===true && metadata.background!==true ? id=>parent.__dshTavernRetrieveDisplayedMessage?.(window,id) || [] : null,
				Popup: modules.createPopup({ document: window.document, parent: parent, token: token,hostDocument:metadata.trustedHostDocument===true }) });
			let regexSaveTimer = null;
			async function persistGlobalRegexes() {
				if (regexSaveTimer !== null) { clearTimeout(regexSaveTimer); regexSaveTimer = null; }
				window.SillyTavern.extensionSettings.regex = regexGroups().global.map(rawRegex);
				await window.SillyTavern.saveSettingsDebounced();
				return window.getTavernRegexes({ type: "global" });
			}
			window.replaceTavernRegexes = async function (regexes, option) {
				const resolved = option && typeof option === "object" ? option : {};
				const items = Array.isArray(regexes) ? copy(regexes) : [];
				if (resolved.type && resolved.type !== "global") throw new Error("当前兼容层只允许脚本修改全局正则");
				if (!resolved.type && resolved.scope && !["all", "global"].includes(resolved.scope)) throw new Error("当前兼容层只允许脚本修改全局正则");
				const globals = resolved.type === "global" ? items : items.filter(function (item) { return item && item.scope === "global"; });
				if (!resolved.type && (!resolved.scope || resolved.scope === "all")) {
					const submittedCharacters = items.filter(function (item) { return item && item.scope === "character"; });
					const currentCharacters = window.getTavernRegexes({ scope: "character", enable_state: "all" });
					if (JSON.stringify(submittedCharacters) !== JSON.stringify(currentCharacters)) throw new Error("当前兼容层不允许脚本修改人物卡内置正则");
				}
				regexGroups().global = globals.map(internalRegex);
				await persistGlobalRegexes();
			};
			window.updateTavernRegexesWith = async function (updater, option) {
				if (typeof updater !== "function") throw new TypeError("酒馆正则更新器必须是函数");
				const current = window.getTavernRegexes(option), draft = copy(current);
				const updated = await updater(draft);
				const next = updated === undefined ? draft : updated;
				await window.replaceTavernRegexes(next, option);
				return window.getTavernRegexes(option);
			};
			window.importRawTavernRegex = function (filename, content) {
				try {
					const raw = JSON.parse(String(content || ""));
					if (!raw || typeof raw !== "object" || !raw.findRegex) return false;
					raw.id = "dsh-regex-" + Date.now() + "-" + Math.random().toString(16).slice(2);
					raw.scriptName = String(filename || "未命名正则");
					regexGroups().global.push(internalRegex(raw));
					if (regexSaveTimer !== null) clearTimeout(regexSaveTimer);
					regexSaveTimer = setTimeout(function () { regexSaveTimer = null; void persistGlobalRegexes().catch(function (error) { console.error(error); }); }, 50);
					return true;
				} catch (_) { return false; }
			};
			function errorScriptId(error, filename) {
                if (error && error.dshTavernScriptId) return error.dshTavernScriptId;
                const match = String(filename || error && error.stack || "").match(/dsh-tavern-script:([^\s):]+)/);
                if (!match) return "";
                try { return decodeURIComponent(match[1]); } catch (_) { return ""; }
            }
			// MVU reports some rejected operations through warn/toastr without throwing.
			let diagnosticCount = 0;
			for (const level of ["warn", "error"]) {
				const original = console[level].bind(console);
				console[level] = function () {
					original.apply(null, arguments);
					if (diagnosticCount++ >= 50) return;
					try {
						const message = Array.from(arguments).map(function (value) { return typeof value === "string" ? value : value && value.message || "[structured diagnostic omitted]"; }).join(" ").slice(0, 4000);
						const failure = Array.from(arguments).find(value => value && value.dshTavernScriptId !== undefined);
						parent.postMessage({ type: "dsh-tavern-helper-diagnostic", token: token, eventId: failure ? failure.dshTavernEventId : activeHostEventId, scriptId: failure ? failure.dshTavernScriptId : errorScriptId(Array.from(arguments).find(value => value && value.stack) || new Error()) || writers.current()?.scriptId || "", level: level, message: message }, "*");
					} catch (_) {}
				};
			}
			window.toastr.warning = function(message,title){window.__dshTavernToast?.("warning",message,title);return console.warn(message)};
			window.toastr.error = function(message,title){window.__dshTavernToast?.("error",message,title);return console.error(message)};
			const ready = Promise.all([
				import("/api/dsh-tavern/vendor/runtime-assets/zod/index.mjs"),
				import("/api/dsh-tavern/vendor/runtime-assets/yaml/index.mjs")
			]).then(function (modules) { window.z = modules[0]; window.YAML = modules[1]; return true; });
			modules.installWorldbookLibrary({window,call,context:()=>state,copy,legacyEntry:legacyWorldbookEntry,legacyPatch:legacyWorldbookPatch});
            modules.installUtilities({window,context:()=>state,post:transport.post,currentScript,
                runAs:(scriptId,run)=>writers.run({...writerOrigin(),scriptId,lifecycleRevision:Number(state.lifecycleRevision)||0},run)});
            presetBridge = modules.installPresetBridge({window,call,context:()=>state,currentScript,post:transport.post,enabled:scriptList.some(s=>s.requiresPresetApi),downloads:metadata.extensionDownloads || scriptList.some(s=>s.requiresPresetApi)});
            nativePresetBridge=modules.installNativePresetBridge({window,call,context:()=>state,currentScript,enabled:scriptList.some(s=>s.requiresNativePresetApi),loadPreset:async name=>{const result=await call('tavernHelperPresets',{command:{kind:'load',name,expectedRevision:Number(state.helperPresetRevision)||0}});return result}});
            modules.installFileBridge(window, call);
            // V3's coordinator already owns scope/feature epochs. Its deferred projections
            // run outside message transactions, retaining script and lifecycle validation.
            window.__dshV3WorldbookHelper=helper=>{
                if(!helper)return helper;
                const owner={scriptId:currentScript().id,eventId:'',lifecycleRevision:Number(state.lifecycleRevision)||0};
                const baselines=new Map(), books=modules.createWorldbookTransfer({call:(method,args)=>call(method,args,owner)});
                const read=async name=>{const result=await books.read(name),entries=copy(result.worldbook.entries||[]);baselines.set(name,copy(entries));return entries};
                return {...helper,getWorldbook:read,replaceWorldbook:async(name,entries)=>{const expectedEntries=baselines.has(name)?copy(baselines.get(name)):await read(name);if(window._.isEqual(entries,expectedEntries))return;const saved=await books.writeEntries(name,copy(entries),expectedEntries);if(saved.worldbook)baselines.set(name,copy(saved.worldbook.entries||[]))}};
            };
            window.__dshReadIzumiBrowserCache=()=>call('tavernHelperBrowserCache',{});
            if(metadata.requiresComposer){window.__dshTavernComposerReady=modules.installComposer(window,call,token,{owned:metadata.persistentOwner===true});if(metadata.persistentOwner===true){window.__dshOwnedComposerBridgeReady=window.__dshTavernComposerReady;window.__dshOwnedComposerScriptId=scriptList.length===1?scriptList[0].id:null;}}
            audioBridge=modules.installAudioBridge({window,context:()=>state,call,currentScript});
            modules.installMirror({window,token,post:transport.post});
            window.getProxyPresetNames = () => copy(state.proxyPresetNames || []);
            scriptStorageBridge = modules.installScriptStorage({ window, context: () => state, currentScript, call, post: transport.post, token });
            modules.installGenerationBridge(window, call, events, () => ({ scriptId: currentScript().id, lifecycleRevision: Number(state.lifecycleRevision || 0), eventId: writerOrigin().eventId }), owner => drainPromptWrites(owner.scriptId), transport.trackTask);
            scriptLibraryBridge = modules.installScriptLibraryBridge({ window, call, context: () => state, currentScript, scriptList, buttonEvent, writer: writerOrigin, recordUnverifiedWrite });
            modules.installSlash({window,call,assertSlash:modules.assertSlash,trusted:metadata.trustedResource,currentScript,publish:transport.post,withScript});
            // Ordinary background events drain their settled work in the epilogue.
            // Persistent owners retain pending/errors but release successful work.
            window.__dshAwaitOriginalWork=metadata.background===true&&metadata.persistentOwner!==true;
            Object.defineProperty(window,'__dshTavernIsPersisted',{value:()=>{try{return !activeHostEventId&&transport.isIdle()&&facade.isPersisted()&&scriptStorageBridge?.isPersisted()===true&&![...promptWritesByScript.values()].some(w=>w.pending.size||w.failures.size)&&window.__dshTavernGenerationBusy?.()!==true;}catch(_){return false;}}});
            if(unloadFetch&&metadata.spUnload){
                window.addEventListener('pagehide',event=>{
                    // This capture listener precedes original retirement/authority close.
                    // A restored BFCache realm keeps the existing resume contract.
                    if(event.persisted||window.__dshTavernIsPersisted()!==true||(scriptList.some(script=>script.id==='extension-sp-database')&&window.__dshOriginalDatabaseIsPersisted?.()!==true))return;
                    transport.freezeForUnload();
                    // A Request object passes the existing asset-only fetch shim
                    // unchanged; only these exact URLs are allowed by frame CSP.
                    for(const participant of metadata.spUnload.participants)void unloadFetch(new Request(participant.path,{method:'POST',mode:'no-cors',credentials:'omit',keepalive:true,body:''})).catch(()=>{});
                },{capture:true});
            }
            if(metadata.persistentOwner===true)window.addEventListener('message',event=>{const data=event.data;if(event.source===window.parent&&data?.token===token&&data.type==='dsh-tavern-sp-game-state'&&data.composerEpoch!==undefined&&window.__dshOwnedComposerEpoch>0&&data.composerEpoch!==window.__dshOwnedComposerEpoch)event.stopImmediatePropagation()});
            modules.installExtensionHost?.(window,{token:metadata.token,background:metadata.background===true,persistentOwner:metadata.persistentOwner===true,post:transport.post,call,captureOwner:()=>({eventId:activeHostEventId}),context:()=>state,flushSettings:retryCall=>facade.flushSettings(retryCall),connectSingleAuthority:modules.connectSpSingleAuthority,createAuthorityBridge:modules.createSpAuthorityBridge});
            modules.installStModules?.(window,metadata.stModules);
            modules.installWhitebox?.(window,{currentScript,context:()=>state,listenHost:events.listenHost,stringHash,assertSlash:modules.assertSlash,
                trusted:metadata.trustedResource,runAs:(scriptId,run)=>writers.run({...writerOrigin(),scriptId,lifecycleRevision:Number(state.lifecycleRevision)||0},run)});
            modules.installStDom?.(window,()=>state);
            modules.installGithubExtensionHost?.(window,{call,context:()=>state,writeExtensionFields:facade.writeExtensionFields,createCocktailChatView:modules.createCocktailChatView});
            databaseBridge = modules.createDatabaseBridge({ window: window, context: function () { return state; }, call: call, loadSqlCode: function () { return call("getTavernSqlCode",{}).then(function(result){return result.sqlCode;}); }, openVisualizer: function () { transport.post({ type: "dsh-tavern-helper-open-database" }); } });
            addEventListener('message',async event=>{if(event.source===parent&&event.data?.token===token&&event.data.type==='dsh-tavern-izumi-open'){if(window.__dshIzumiWasShutdown===true){await window.__dshTavernFlushScriptStorage?.();transport.post({type:'dsh-tavern-helper-reload-request'});return}window.__dshOpenIzumi?.();if(event.data.quick)window.__dshOpenIzumiQuick?.()}});
            window.__dshTavernReadScriptSource = digest => call("getTavernScriptResource", { digest }).then(result => {
                const initial=result.initialScriptDatabase;
                if(initial){
                    const database=initial.database,current=state.database;
                    if(initial.chatId!==state.chatId||initial.branchId!==(state.branchId||'')||initial.lifecycleRevision!==Number(state.lifecycleRevision||0)||
                        !current||!Number.isSafeInteger(database?.revision)||database.revision<current.revision||
                        state.databaseInitialized&&database.revision===current.revision&&database.dataRevision!==current.dataRevision)
                        throw Error('原数据库快照所属聊天或版本已变化，脚本未启动');
                    state.database=database;
                    state.databaseInitialized=true;
                    databaseBridge.sync(database);
                }
                return result.content;
            });
            const scriptTreesReady = state.scriptTreesDigest ? window.__dshTavernReadScriptSource(state.scriptTreesDigest).then(content => { state.scriptTrees = JSON.parse(content); }) : Promise.resolve();
            window.__dshTavernHelperReady = initializationTiming.wait("dependencies", Promise.all([ready, databaseBridge.ready, scriptTreesReady,presetBridge.ready,nativePresetBridge.ready,metadata.persistentOwner===true?window.__dshTavernComposerReady?.then(bridge=>bridge.ready):undefined]));
            if(typeof parent!=="undefined")parent.postMessage({type:"dsh-tavern-helper-initialization-progress",token,stage:"dependencies",compactHistory:metadata.compactHistory},"*");
			void window.__dshTavernHelperReady.catch(function (error) {
				parent.postMessage({ type: "dsh-tavern-helper-bootstrap-failed", token: token, message: String(error && error.message || error || "人物卡脚本依赖加载失败") }, "*");
			});
			addEventListener("error", function (event) {
				const target = event && event.target;
				const resource = target && target !== window ? String(target.src || target.href || "") : "";
				const message = event && event.message ? String(event.message) : (resource ? "资源加载失败: " + resource : "人物卡脚本加载失败");
				parent.postMessage({ type: "dsh-tavern-helper-script-runtime", token: token, scriptId: errorScriptId(event.error, event.filename), level: "error", message: message }, "*");
			});
			addEventListener("unhandledrejection", function (event) {
				parent.postMessage({ type: "dsh-tavern-helper-script-runtime", token: token, scriptId: errorScriptId(event.reason), eventId: event.reason && event.reason.dshTavernEventId || "", method: event.reason && event.reason.dshTavernMethod || "", level: "error", message: String(event.reason && event.reason.message || event.reason || "人物卡脚本 Promise 失败") }, "*");
			});
			parent.postMessage({ type: "dsh-tavern-helper-script-ready", token: token }, "*");
		}
