		function createTavernHelperScriptRuntime(options) {
			const hostWindow = options && options.window || window;
			const hostDocument = options && options.document || document;
			const releaseHostStylesheetBridge = createTavernHostStylesheetBridge({ window: hostWindow });
			const invoke = options && options.rpc || rpc;
			const reportError = options && options.reportError || function (source, error) { tavernErrorHub.report(source, error, {sessionId:activeSessionId}); };
			const resolveError = options && options.resolveError || function (source, beforeAt) { tavernErrorHub.resolve(source, beforeAt); };
			const publishMutation = options && options.onMutation || function (sessionId) { liveTavernView.invalidate(sessionId); };
            const worldbookRefreshes=new Map();
            function reportMutation(sessionId,method,result){
                if(!["patchTavernHelperWorldbook", "replaceTavernHelperWorldbook","saveTavernWorldInfo","tavernHelperWorldbookLibrary"].includes(method)){publishMutation(sessionId,method,result);return}
                const previous=worldbookRefreshes.get(sessionId);
                if(previous){previous.latest=[sessionId,method,result];return}
                const pending={latest:null,timer:null};worldbookRefreshes.set(sessionId,pending);publishMutation(sessionId,method,result);
                pending.timer=hostWindow.setTimeout(()=>{worldbookRefreshes.delete(sessionId);if(pending.latest)publishMutation(...pending.latest)},2000);
            }
			const onReady = options && typeof options.onReady === "function" ? options.onReady : function () {};
			const onRecordReady = typeof options?.onRecordReady === 'function' ? options.onRecordReady : function () {};
			const onMvuLoadState = options && options.onMvuLoadState || function () {};
			const initializationTimeoutMs = Math.max(1000, Number(options && options.initializationTimeoutMs) || 15000);
			const eventTimeoutMs = Math.max(10, Number(options && options.eventTimeoutMs) || 15000);
			const now = options && options.now || Date.now;
			const records = new Map();
            let unloadAccess=null;
			const officialMvuSources = new WeakSet();
            let expectedScriptIds = [];
            let mvuDependency = null, mvuReadyOwner = null, mvuDependencyEpoch = 0, mvuStoppedScope = null;
			const pendingEvents = new Map();
            const databaseProviders = createTavernDatabaseProviderRouter({ records, post, schedule:hostWindow.setTimeout.bind(hostWindow), cancel:hostWindow.clearTimeout.bind(hostWindow) });
            function databasePanelCommand(event){const detail=event.detail;if(!detail||detail.sessionId!==activeSessionId||detail.accepted)return;detail.accepted=true;databaseProviders.requestPanel(detail.sessionId,detail.operation).then(detail.resolve,detail.reject)}
            hostWindow.addEventListener('dsh-tavern-database-panel-command',databasePanelCommand);
            const spProvider=()=>[...records.values()].find(record=>record.sessionId===activeSessionId&&record.scripts.has('extension-sp-database'));
            let spInputContext=null;
            const spLogical=()=>{const record=spProvider();return !!record?.spZeroLayerViewActive||((record?.context||spInputContext)?.messages||[]).some(message=>{const value=message.pluginData?._acu_zero_layer_v1||message._acu_zero_layer_v1;return value&&value.exitManifest?.phase!=='committed'})};
            const releaseSpNativeInput=installTavernSpNativeInputGate(hostWindow,{identity:()=>activeSessionId,getRoot:()=>migrationHost?.composerRoot(activeSessionId),getInput:()=>migrationHost?.composerInput(activeSessionId),logical:spLogical,submit:async(text,sessionId,signal)=>{signal?.throwIfAborted();const provider=spProvider(),expected={id:provider?.id,chatId:provider?.context.chatId,lifecycleRevision:Number(provider?.context.lifecycleRevision||0)};const abort=()=>{void databaseProviders.requestPanel(sessionId,{kind:'zero-stop'},expected).catch(error=>reportError('零层停止',error))};signal?.addEventListener('abort',abort,{once:true});try{return await databaseProviders.requestPanel(sessionId,{kind:'zero-input',text},expected)}finally{signal?.removeEventListener('abort',abort)}},report:error=>reportError('零层输入',error)});
            const sourceRequests = new Map();
			const closedEventIds = new Set();
			const closedEventOrder = [];
			const reportedEventTimeouts = new Set();
			const allowedMethods = new Set(["tavernFrontendCharacterCatalog","tavernSpWebRequest","prepareTavernSpQuietPrompt","prepareTavernOriginalDatabaseMutation","setTavernMvuActivity","selectTavernFrontendWorldInfo","startTavernFrontendGeneration","startTavernFrontendMainGeneration","tavernHelperBrowserCache","tavernHelperComposer","triggerTavernSlash","tavernHelperDatabaseTemplates","tavernHelperChatFiles","tavernHelperIzumiConnection","tavernHelperPresets","tavernHelperIzumiAdvice","tavernHelperAudio","mutateTavernHelperHistory","tavernHelperWorldbookLibrary","tavernScriptStorage", "fillTavernScriptDatabase", "getTavernScriptResource", "editTavernRuntimeScripts", "startTavernHelperGeneration", "pollTavernHelperGeneration", "stopTavernHelperGeneration", "listTavernHelperModels", "commitTavernScriptDatabase", "tavernScriptImages", "tavernScriptFiles", "getTavernScriptLibrary", "changeTavernScriptLibrary", "generateTavernHelperRaw", "updateTavernHelperPrompts", "updateTavernHelperVariables", "updateTavernHelperMessages", "createTavernHelperMessages", "getTavernHelperWorldbook", "patchTavernHelperWorldbook", "replaceTavernHelperWorldbook", "saveTavernExtensionSettings", "loadTavernWorldInfo", "saveTavernWorldInfo", "saveTavernChatData"]);
			for(const method of ['beginTavernSpAuthority','chooseTavernSpAuthority','publishTavernSpAuthorityCache','getSpDatabase'])allowedMethods.add(method);
            const spOwnedTaskMethods=new Set(['getTavernSpOwnedTaskIdentity','registerTavernSpOwnedTask','cancelTavernSpOwnedTask','dispatchTavernSpOwnedTask','checkpointTavernSpOwnedTask','modelTavernSpOwnedTask','assertTavernSpOwnedTask','commandTavernSpOwnedTask','prepareTavernSpOwnedSaveRetry']);
            for(const method of spOwnedTaskMethods)allowedMethods.add(method);
			// Page-only calls that cannot write host state; a background runtime skips them (R8 Z61).
			const foregroundOnlyMethods = new Set(["tavernHelperComposer"]);
            allowedMethods.add('tavernSpZeroLayerView');foregroundOnlyMethods.add('tavernSpZeroLayerView');
			let activeSessionId = "";
            let releaseHostComposer = null;
            let releaseSlashComposer = null;
			let root = null, scriptWindow = null;
            // Card insertions that cannot be traced to one script frame belong to the open game, as do
            // those of script UI frames, which have no scope of their own and end with the game (Z91).
            let gameArtifacts = null;
            function gameArtifactOwner(frameToken) {
                if (!gameArtifacts) { const owner = token(), tokens = new Set([owner]); gameArtifacts = { owner, tokens, scope: createTavernHostArtifactScope({ document: hostDocument, ownsToken: value => tokens.has(value) }) }; }
                if (frameToken) gameArtifacts.tokens.add(frameToken);
                return gameArtifacts.owner;
            }
            const uiRoots = new Map();
            const legacyMenus = hostDocument?.defaultView ? ensureTavernLegacyMenus(hostWindow) : null;
            const requestedUi = new Set();
			let previous = null;
			let eventSequence = 0;
			let readinessKey = "";
			let announcedReadinessKey = "";
			function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
			function token() { return hostWindow.crypto && typeof hostWindow.crypto.randomUUID === "function" ? hostWindow.crypto.randomUUID() : String(Date.now()) + ":" + String(Math.random()); }
			function stringHash(value, seed) {
				if (typeof value !== "string") return 0;
				let h1 = 0xdeadbeef ^ (Number(seed) || 0), h2 = 0x41c6ce57 ^ (Number(seed) || 0);
				for (let index = 0; index < value.length; index += 1) { const code = value.charCodeAt(index); h1 = Math.imul(h1 ^ code, 2654435761); h2 = Math.imul(h2 ^ code, 1597334677); }
				h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
				h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
				return 4294967296 * (2097151 & h2) + (h1 >>> 0);
			}
			function buttonEvent(scriptId, name) { return String(scriptId) + "_" + stringHash(String(name || "")); }
			function closeEventId(eventId) {
				const id = String(eventId || "");
				if (!id || closedEventIds.has(id)) return;
				closedEventIds.add(id);
				databaseProviders.invalidate();
				closedEventOrder.push(id);
				while (closedEventOrder.length > 100) closedEventIds.delete(closedEventOrder.shift());
			}
			function uiRequestMatchesRecord(kind, record) {
                return kind === (record.uiKind || "shared") || (kind.startsWith('script:') && record.scripts.has(kind.slice(7)));
            }
            let initializationStateKey = "";
            // A cache rejection is evidence about an already running original.
            // It must never complete the script's first CHAT_CHANGED or hydration.
            function updateOwnedSpReadiness(record,script) {
                const started=records.size===1&&!record.remoteOwner&&record.sessionId===activeSessionId&&record.scripts.size===1&&
                    record.context.chatId&&script.sourceDigest&&record.loaded&&script.loaded&&record.readyAnnounced&&
                    record.subscriptionsReady&&script.subscriptionsReady&&script.subscriptions?.size>0&&record.subscriptions.size>0&&
                    !record.initializationWorkPending&&!record.initializationWorkWaiting&&!record.initializationWorkFailed&&
                    !record.initializationWorkTimedOut&&!record.initializationCancelled&&!record.initializationFailed&&!script.initializationFailed;
                if(started&&record.databaseReady===true)record.spStarted=true;
                record.cacheRetryAvailable=Boolean(started&&record.spStarted&&record.databaseReady===false&&record.cacheRetrySignal);
                if(!started)record.cacheRetrySignal=false;
            }
            function publishInitializationState() {
                // Formal failures invalidate unsent work even if the owner is
                // still waiting for an explicit native confirmation/recovery.
                // Presentation-only waiting/timed-out flags are not failures.
                databaseProviders.invalidate();
                const scripts = Array.from(records.values()).flatMap(record => Array.from(record.scripts.values()).map(script => ({ record, script })));
                if(options?.ownedSp===true||options?.spOwned===true)for(const {record,script} of scripts){
                    if(script.id==='extension-sp-database')updateOwnedSpReadiness(record,script);
                }
                const pending = scripts.filter(({ record, script }) => record.initializationWorkPending || record.initializationWorkWaiting || (!script.subscriptionsReady && !script.initializationFailed) || ((options?.ownedSp===true||options?.spOwned===true)&&script.id==='extension-sp-database'&&record.databaseReady!==true&&!script.initializationFailed&&!record.initializationWorkFailed&&!record.initializationWorkTimedOut)).length;
                const failed = scripts.filter(({ record, script }) => script.initializationFailed || record.initializationWorkFailed || record.initializationWorkTimedOut || (script.id === record.mvuCoreId && mvuInitializationError(record))).length;
                const mvuPending = Array.from(records.values()).some(record => record.mvuCoreId && !mvuInitializationError(record) && !mvuDataReady(record));
                const state = scripts.length ? { sessionId: activeSessionId, phase: mvuCompanionFailure() ? "failed" : pending || mvuPending ? "initializing" : failed ? "failed" : "ready", total: scripts.length, pending, failed:Math.max(failed,mvuCompanionFailure()?1:0), spTimedOut: Array.from(records.values()).some(record => record.initializationWorkTimedOut === true) } : null;
                // Notify the lease even when presentation remains "initializing".
                const key = JSON.stringify(state)+(scripts.some(({record})=>record.cacheRetryAvailable)?':cache-retry':'');
                if (key === initializationStateKey) return;
                initializationStateKey = key;
                options?.onInitializationState?.(state);
            }
            function maybeAnnounceReady() {
                for(const record of records.values())if(!record.window&&record.loaded&&[...requestedUi].some(kind=>uiRequestMatchesRecord(kind,record)))openRecordUi(record);
				for(const record of records.values()){
					if(!record.loaded||!record.subscriptionsReady||record.initializationFailed||record.readyAnnounced||mvuInitializationError(record))continue;
                    // The official core publishes Mvu before the companion barrier and registers
                    // CHAT_CHANGED after it. Reserve its one startup dispatch for that listener.
                    if (record.scripts.get(record.mvuCoreId)?.system === "official-mvu" && !record.subscriptions.has("CHAT_CHANGED")) continue;
					record.readyAnnounced=true;
                    record.initializationWorkPending = true;
                    record.initializationWorkFailed = false;
					const ids=Array.from(record.scripts.values()).filter(script=>script.subscriptionsReady&&!script.initializationFailed).map(script=>script.id);
                    Promise.resolve(record.remoteOwner ? record.remoteAttached : onRecordReady(record.sessionId, ids, record.token)).catch(function(error){
                        if (records.get(record.id) !== record) return;
                        const waiting = error?.code === "DSH_TAVERN_SP_INITIALIZING" && record.scripts.has("extension-sp-database");
                        record.initializationWorkWaiting = waiting && !record.databaseReady;
                        record.initializationWorkFailed = !waiting;
                        record.initializationWorkError=String(error?.message||error).slice(0,4000);
                        if (record.initializationWorkWaiting && !record.initializationWorkTimer) {
                            // Presentation deadline only, matching the original SP hydration window.
                            // Never bypass its authority or event/write readiness gates.
                            record.initializationWorkTimer = hostWindow.setTimeout(function () {
                                if (records.get(record.id) !== record || !record.initializationWorkWaiting) return;
                                record.initializationWorkTimer = null;
                                record.initializationWorkWaiting = false;
                                record.initializationWorkTimedOut = true;
                                publishInitializationState();
                            }, 91000);
                        }
                        if(!waiting && error?.code!=="DSH_TAVERN_RUNTIME_REPLACED")reportError("人物卡脚本初始化",error);
                    }).finally(function () {
                        if (records.get(record.id) !== record) return;
                        record.initializationWorkPending = false;
                        publishInitializationState();
                    });
				}
                publishInitializationState();
				if (!readinessKey || records.size === 0 || announcedReadinessKey === readinessKey) return;
                if (expectedScriptIds.some(id => !Array.from(records.values()).some(record => record.scripts.has(id)))) return;
				if (Array.from(records.values()).some(function (record) { return mvuInitializationError(record); })) return;
				if (Array.from(records.values()).some(function (record) { return !record.loaded || (!record.subscriptionsReady && !record.initializationFailed); })) return;
				for (const record of records.values()) { post(record, {type:'dsh-tavern-helper-companions-ready'}); record.companionsAnnounced = true; }
				announcedReadinessKey = readinessKey;
				// The core initializes message 0 only after this barrier; its deadline starts here (Z93).
				for (const record of records.values()) syncMvuDataReadiness(record);
				Promise.resolve(onReady(activeSessionId)).catch(function (error) { if (error?.code !== "DSH_TAVERN_RUNTIME_REPLACED") reportError("人物卡脚本初始化", error); });
			}
			function settleInitialization(record, error, failurePhase) {
				if (record.initializationTimer) hostWindow.clearTimeout(record.initializationTimer);
				record.initializationTimer = null;
				if (error && !record.subscriptionsReady) {
                    record.loadHistory = null;
                    record.mvuStartCancelled = String(error.message || error);
                    post(record,{type:'dsh-tavern-mvu-start-cancel',error:record.mvuStartCancelled});
					recordMvuLoadDiagnostic(record, { phase: failurePhase || "initialization-timeout", failureStep: record.mvuLoadState ? "initialization" : "bootstrap", message: String(error.message || error).slice(0, 2000) });
					if (record.mvuCoreId && !record.scripts.get(record.mvuCoreId)?.subscriptionsReady) onMvuLoadState({ phase: "error", canRetry: false, error: String(error.message || error) });
					record.initializationFailed = true; record.initializationErrorAt = Date.now();
					const unfinished = Array.from(record.scripts.values()).filter(function (script) { return !script.subscriptionsReady && !script.initializationFailed; });
					for (const script of unfinished) { script.initializationFailed = true; script.initializationError = String(error && error.message || error).slice(0, 4000); }
					const message = String(error && error.message || error || "初始化失败");
					if (message !== record.lastRuntimeError) {
						record.lastRuntimeError = message;
						const source = unfinished.length === 1 ? "人物卡脚本「" + unfinished[0].name + "」" : "人物卡共享脚本沙箱";
						reportError(source, new Error(message));
                            record.initializationErrorAt = Date.now();
					}
				}
				publishMvuDependencyState();
				maybeAnnounceReady();
			}
            function ensureRoot(id = 'shared', title = '原版脚本界面') {
                if (uiRoots.get(id)?.isConnected !== false && uiRoots.has(id)) return uiRoots.get(id);
                const container = hostDocument.createElement('div');
                container.id = id === 'shared' ? 'dsh-tavern-helper-script-host' : 'dsh-tavern-helper-script-host-' + id.replace(/[^a-zA-Z0-9_-]/g, '_');
                const bar = hostDocument.createElement('div'); bar.className = 'dsh-floating-titlebar'; bar.textContent = title;
                const close = hostDocument.createElement('button'); close.type = 'button'; close.textContent = '最小化'; close.onclick = () => closeRecordUi(records.get(id)); bar.appendChild(close); container.appendChild(bar);
                if(id==='shared'&&!legacyMenus){const menu=hostDocument.createElement('div');menu.id='extensionsMenu';menu.setAttribute?.('aria-label','脚本扩展菜单');if(menu.style)menu.style.cssText='display:flex;flex-wrap:wrap;gap:10px;padding:12px;color:#eee;font:14px system-ui';container.appendChild(menu);}
                container.hidden = true; uiRoots.set(id, container); if(id === 'shared') root = container;
                (hostDocument.body || hostDocument.documentElement).appendChild(container);
                return container;
            }
			function decorateHelperContext(value, fallback) {
				const source = value && typeof value === "object" ? value : {};
				const history = Array.isArray(source.messages) && Object.isFrozen(source.messages) && options?.spOwned === true
					&& options.isOwnedHistory?.(source.messages) && !("toJSON" in Object.prototype || "toJSON" in Array.prototype) ? source.messages : null;
				const context = clone(history ? {...source, messages: []} : source);
                // The host view has a single global regex copy; the ST frame API
                // still exposes extension_settings.regex as an ordinary property.
                if(value?.extensionSettings&&Object.hasOwn(value.extensionSettings,'regex'))context.extensionSettings={...context.extensionSettings,regex:clone(value.extensionSettings.regex)};
                if(value?.regexScripts&&Object.hasOwn(value.regexScripts,'global'))context.regexScripts={...context.regexScripts,global:clone(value.regexScripts.global)};
				const previous = fallback && typeof fallback === "object" ? fallback : {};
				// Save acknowledgements project chat fields, not the full preset catalog
				// revision. Retain its composite stamp until an actual view replaces it.
				for (const key of ["character", "characterVariables", "chatId", "playerName", "characterName", "worldbook", "mvuExtraAnalysis", "helperPresetRevision"]) {
					if (context[key] === undefined && previous[key] !== undefined) context[key] = clone(previous[key]);
				}
				if (!context.scriptVariables || typeof context.scriptVariables !== "object") context.scriptVariables = clone(previous.scriptVariables || {});
				context.playerName = String(context.playerName || "你");
				context.characterName = String(context.characterName || context.character && context.character.name || "角色");
				function decorate(message) { decorateScriptMessage(message, context); }
				if (history) context.messages = decorateOwnedHistory(history, context, decorate);
				else for (const message of Array.isArray(context.messages) ? context.messages : []) decorate(message);
				return context;
			}
			let helperContextMemo=null;
            // The memo owns the raw JSON from before ST decorations. Hash it once
            // per shared history, never the frame's writable or optimistic state.
            async function receiptPrefix(history, sessionId) {
                const {chatId, branchId, lifecycleRevision, json} = history;
                const {messages} = JSON.parse(json);
                messages.pop();
                const bytes = new hostWindow.TextEncoder().encode(JSON.stringify([sessionId, chatId, branchId, lifecycleRevision, messages]));
                const digest = await hostWindow.crypto.subtle.digest("SHA-256", bytes);
                return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
            }
            async function invokeWithReceiptHistory(method, args, sessionId, history, assertCurrent) {
                // Hashing may be unavailable on an insecure origin. The write only
                // happens once, outside the optional negotiation's error handler.
                const prefix = await (history.receiptPrefix ||= receiptPrefix(history, sessionId).catch(() => null));
                assertCurrent();
                if (prefix) args.apiCallOrigin.receiptPrefixV1 = prefix;
                const result = await invoke(method, args, sessionId);
                const context = result?.context, packet = context?.messages;
                if (!packet || Array.isArray(packet)) return result;
                if (!prefix || packet.receiptPrefixV1 !== prefix || context.chatId !== history.chatId ||
                    context.branchId !== history.branchId || context.lifecycleRevision !== history.lifecycleRevision ||
                    packet.last?.message_id !== history.rows.length - 1) throw Error("脚本写入回执历史与请求不一致");
                // Capture the request's own history across newer views and late
                // replies. Each caller gets ordinary, independent writable rows.
                const {messages} = JSON.parse(history.json);
                messages[messages.length - 1] = packet.last;
                context.messages = messages;
                return result;
            }
            function helperContext(view, scripts) {
                const revision=view?.tavernHelper?.contextRevision;
                if(revision && helperContextMemo?.revision===revision)return helperContextMemo.context;
                const context = {...(view && view.tavernHelper || {})};
                context.scriptVariables={...context.scriptVariables};
				if (!context.scriptVariables || typeof context.scriptVariables !== "object") context.scriptVariables = {};
				for (const script of scripts) if (!Object.prototype.hasOwnProperty.call(context.scriptVariables, script.id)) context.scriptVariables[script.id] = clone(script.data || {});
				const character = clone(view && view.card || null);
				if (character && typeof character === "object" && (!character.data || typeof character.data !== "object")) character.data = clone(character);
				context.character = character;
				context.chatId = String(view && view.chatId || "");
				context.playerName = String(view && view.playerName || "你");
				context.characterName = String(character && character.name || "角色");
				context.worldbook = view && view.tavernHelperWorldbook || null;
                // A single local consumer has no sibling to reuse its row
                // signatures. The remote SP placeholder has no script document.
                const rows = context.messages;
                const shared = options?.spOwned !== true && scripts.length > 1 && Array.isArray(rows)
                    && scripts.filter(script => !script.remoteSp).length > 1
                    && !("toJSON" in context || "toJSON" in Array.prototype);
                let historyJson, history;
                if (shared) {
                    // Split the existing JSON clone at the original field position.
                    // Keep the original key even if an earlier getter installs
                    // rows.toJSON. JSON.stringify looks it up exactly once.
                    context.messages = {toJSON() {
                        historyJson = JSON.stringify({__proto__: null, messages: rows});
                        return [];
                    }};
                }
                const decorated = decorateHelperContext(context);
                if (shared) {
                    history = restoreLocalScriptHistory(historyJson, decorated, helperContextMemo?.history);
                    prepareScriptFields(decorated);
                }
                helperContextMemo = revision || history ? {revision, context: decorated, history} : null;
                return decorated;
			}
			function post(record, message, delivery) {
                if(record.remoteOwner){
                    if(records.get(record.id)!==record)return;
                    if(message.type==='dsh-tavern-helper-context'){record.remoteSurface?.sync?.({context:record.context});if(message.context===record.context)refreshRemoteSp(record);return;}
                    if(message.type==='dsh-tavern-original-database-command'){
                        void remoteSpCommand(record,{kind:'database-command',operation:message.operation},delivery).then(result=>{
                            databaseProviders.receive(record,{type:'dsh-tavern-original-database-result',requestId:message.requestId,ok:true,result});
                        },error=>databaseProviders.receive(record,{type:'dsh-tavern-original-database-result',requestId:message.requestId,ok:false,error:String(error.message||error)}));return;
                    }
                    if(message.type==='dsh-tavern-helper-event')void emitToRecord(record,message.name,message.args,record.context,null,message.eventId).catch(error=>reportError('SP 远程事件',error));
                    return;
                }
				// A module can await an authenticated RPC before the iframe load event.
                // Events and context still wait for load; replies must break that bootstrap dependency.
                if (records.get(record.id) !== record || (!record.loaded && !["dsh-tavern-helper-response", "dsh-tavern-mvu-dependency-state", "dsh-tavern-mvu-start-cancel"].includes(message.type)) || !record.frame.contentWindow) return;
				const scoped = Object.assign({},message);
                let packet;
				if (scoped.context) {
					const context = projectTavernScriptContext(Object.assign({}, record.context, scoped.context),Array.from(record.scripts.keys()),record.policy, false);
					if (message.type === "dsh-tavern-helper-context") {
						record.contextSender ||= createTavernScriptContextSender({deferCommit: true});
                        packet = message.loadHistory
                            ? record.contextSender.encode(context, false, message.loadHistory)
                            : record.contextSender.encode(context, message.forceSnapshot);
                        if (!packet) return;
                        scoped.contextUpdate = packet.update;
						delete scoped.context; delete scoped.forceSnapshot; delete scoped.loadHistory;
					} else scoped.context = context;
				}
				if (scoped.result) scoped.result = projectTavernScriptResult(scoped.result,Array.from(record.scripts.keys()),record.policy);
                if(delivery&&!delivery.canSend())return;
				record.frame.contentWindow.postMessage(Object.assign({ token: record.token }, scoped), "*");
                packet?.commit();
                delivery?.begin();
			}
			function snapshot(context) {
				const messages = Array.isArray(context && context.messages) ? context.messages : [];
				const latest = messages[messages.length - 1] || null;
				return {
					lifecycleRevision: Math.max(0, Number(context && context.lifecycleRevision) || 0),
					count: messages.length,
					latestId: latest ? Number(latest.message_id) : -1,
					latestRole: latest && latest.role || "",
					latestMessage: latest && latest.message || "",
					latestSwipe: latest ? Number(latest.swipe_id) || 0 : 0,
					latestVariables: JSON.stringify(latest && latest.variables || {})
				};
			}
			function eventsBetween(before, after) {
				if (!before) return [];
				if (after.lifecycleRevision !== before.lifecycleRevision) return [];
				if (after.count < before.count) return [{ name: "MESSAGE_DELETED", args: [before.latestId] }];
				if (after.count > before.count) {
					if (after.latestRole === "assistant") return [{ name: "MESSAGE_RECEIVED", args: [after.latestId] }];
					return [{ name: "MESSAGE_SENT", args: [after.latestId] }];
				}
				if (after.latestSwipe !== before.latestSwipe) return [{ name: "MESSAGE_SWIPED", args: [after.latestId] }];
				if (after.latestMessage !== before.latestMessage) return [{ name: "MESSAGE_EDITED", args: [after.latestId] }];
				if (after.latestVariables !== before.latestVariables) return [{ name: "mag_variable_update_ended", args: [] }];
				return [];
			}
			function flushCompatibility(record) {
				if (record.compatibilityTimer) hostWindow.clearTimeout(record.compatibilityTimer);
				record.compatibilityTimer = null;
				const calls = Array.from(record.compatibilityPending.values());
				record.compatibilityPending.clear();
				const task = record.compatibilityTail.then(async function () {
					for (let offset = 0; offset < calls.length; offset += 64) {
						await invoke("recordTavernCompatibilityCalls", { runtimeId: record.compatibilityId, calls: calls.slice(offset, offset + 64) }, record.sessionId);
					}
				});
				record.compatibilityTail = task.catch(function () {
					// Recording failures are visible, but must not break the plugin's safe no-op.
					reportError("兼容能力调用记录", new Error("缺失能力记录保存失败，部分调用可能未记录"));
				});
				return record.compatibilityTail;
			}
            const remoteUiClosures=new Set();
            function closeRemoteSpUi(record){
                if(!record.remoteOwner||record.backgroundRemoteSp||!record.remoteIdentity)return Promise.resolve();
                if(record.remoteClosePromise)return record.remoteClosePromise;
                // Start the authenticated keepalive while the viewer lease and
                // record are still valid. Retirement waits for this reply.
                const surfaceReceipts=[...(record.remoteSurfaceRequests?.values()||[])].filter(entry=>!entry.acknowledged).map(entry=>({id:entry.id,settled:entry.settled===true,...entry.settled?entry.error?{error:entry.error}:{result:entry.result}:{}}));
                const task=Promise.resolve(invoke('commandTavernSpOwner',{...remoteSpIdentity(record),operation:{kind:'viewer-detach',composerEpoch:record.remoteComposerEpoch,surfaceReceipts}},record.sessionId,{keepalive:true})).then(reply=>{if(reply?.completed!==true||reply.result?.detached!==true&&reply.result?.superseded!==true)throw Error('SP 原界面退出未获确认');return reply;});
                record.remoteClosePromise=task;remoteUiClosures.add(task);
                void task.catch(error=>reportError('SP 原界面退出',error));
                void task.finally(()=>remoteUiClosures.delete(task)).catch(()=>{});
                return task;
            }
			function removeRecord(id, retiringRecords) {
				const record = records.get(id);
				if (!record) return;
                record.loadHistory = null;
                closeRemoteSpUi(record);
                record.remoteComposer?.dispose({notify:false});
                record.releaseDisplayedMessage?.();
                if(record.remoteSurfaceTimer)hostWindow.clearTimeout(record.remoteSurfaceTimer);
                if(record.remoteRecoveryTimer)hostWindow.clearTimeout(record.remoteRecoveryTimer);
                for(const controller of record.remoteControllers||[])controller.abort();record.remoteControllers?.clear();
                record.remoteSaveRecoveryReject?.(Error('SP 保存恢复界面已退出'));delete record.remoteSaveRecoveryReject;record.remoteDialogRecoveryReject?.(Error('SP 确认恢复界面已退出'));delete record.remoteDialogRecoveryReject;record.remoteDisposed=true;record.remoteSurface?.dispose?.({close:false});
                databaseProviders.remove(record, retiringRecords);
                if(record.scripts.has('extension-sp-database'))tavernSpLiveSurfaces.disposeScope({sessionId:record.sessionId,lifecycleRevision:record.context.lifecycleRevision});
                record.releaseMenu?.();
                if(record.composerStop)record.composerStop();
				void flushCompatibility(record);
				for (const [eventId, pending] of pendingEvents) {
					if (pending.record !== record) continue;
					hostWindow.clearTimeout(pending.timer);
					closeEventId(eventId);
					pendingEvents.delete(eventId);
					pending.reject(Object.assign(new Error("人物卡脚本运行时已重置，事件未完成"), { code: "DSH_TAVERN_RUNTIME_REPLACED" }));
				}
				if (record.initializationTimer) hostWindow.clearTimeout(record.initializationTimer);
                if (record.initializationWorkTimer) hostWindow.clearTimeout(record.initializationWorkTimer);
				if (record.mvuDataTimer) hostWindow.clearTimeout(record.mvuDataTimer);
				if (record.trustedCardMode && record.frame) releaseTavernHostJQueryHandlers(hostWindow, record.frame.contentWindow);
				record.window?.dispose(); record.container?.remove(); uiRoots.delete(id); if (id === "shared") root = null;
                record.frame?.remove();
				if (record.hostArtifacts) record.hostArtifacts.dispose();
                if (record.releaseInsertions) record.releaseInsertions();
				records.delete(id);
				announcedReadinessKey = "";
			}
            function closeRecordUi(record, surfaceClosed = false) {
                hostWindow.__dshTavernPendingScriptUi=(hostWindow.__dshTavernPendingScriptUi||[]).filter(p=>p.sessionId!==activeSessionId||(record&&!uiRequestMatchesRecord(p.kind||'companion',record)));
                if(record){for(const kind of requestedUi)if(uiRequestMatchesRecord(kind,record))requestedUi.delete(kind);}else requestedUi.clear();
                for (const item of record ? [record] : records.values()) {
                    if (item.window) item.window.hide(); else if(item.container) { item.container.hidden = true; item.container.style.display = 'none'; }
                    if(item.remoteOwner&&!surfaceClosed)void item.remoteSurface?.close?.({notify:false}).catch(error=>reportError('SP 原界面关闭',error));
                }
            }
            function openRecordUi(record) {
                if(record.backgroundRemoteSp)return;
                requestedUi.add(record.uiKind || "shared");
                if(record.remoteOwner){
                    if(!record.window)record.window=createTavernScriptWindow(hostWindow,record.container,()=>closeRecordUi(record),()=>retryRemoteSpSave(record).catch(error=>reportError('SP 原保存重试',error)), {key:record.id,title:record.name});
                    record.window.open();record.frame.hidden=true;
                    if(record.remoteSurface)void record.remoteSurface.open({recover:record.remoteUiReady!==true}).catch(error=>{
                        if((records.get(record.id)!==record||record.remoteDisposed)&&(error?.name==='AbortError'||['DSH_TAVERN_RUNTIME_REPLACED','DSH_TAVERN_REMOTE_UI_REPLACED'].includes(error?.code)))return;
                        reportError('SP 原界面打开',error);
                    });
                    return;
                }
                if(legacyMenus&&!record.uiKind){
                    if(!record.subscriptionsReady&&!record.initializationFailed)return;
                    if(legacyMenus.hasScriptEntries()){closeRecordUi(record);legacyMenus.open('extensions',hostDocument.getElementById('extensionsMenuButton'));return;}
                }
                const container = record.container;
                if (!record.window) record.window = createTavernScriptWindow(hostWindow, container, () => closeRecordUi(record), () => post(record, { type: 'dsh-tavern-retry-script-storage' }), { key: record.id, title: record.name, frame: record.frame, token: record.token });
                record.window.open(); record.frame.hidden = false;
                if(record.uiKind==='preset')post(record,{type:'dsh-tavern-izumi-open'});
                if(record.uiKind.startsWith('extension-'))post(record,{type:'dsh-tavern-extension-open'});
                record.frame.style.cssText = 'display:block;width:100%;height:100%;min-height:0;flex:1;border:0;background:transparent';
            }
            function mvuCompanionFailure() {
                if(!mvuDependency)return '';
                if(mvuStoppedScope?.sessionId===activeSessionId&&Array.from(records.values()).some(record=>Number(record.context?.lifecycleRevision||0)===mvuStoppedScope.lifecycleRevision))return mvuStoppedScope.reason;
                for(const record of records.values())for(const script of record.scripts.values()){
                    if(script.id!==record.mvuCoreId && script.initializationFailed)return 'MVU 配套脚本「'+script.name+'」初始化失败，尚不能排除其验证职责；变量结算已暂停。';
                }
                return '';
            }
			function mvuInitializationError(record) {
				const core = record && record.scripts.get(record.mvuCoreId);
				return core && core.initializationFailed ? "MVU 模块加载失败：" + (core.initializationError || "初始化未完成") + "\n请刷新页面或重启酒馆后重试。" : record && record.mvuDataError || "";
			}
            function mvuDependencyStatus() {
                if (!mvuDependency) return null;
                const owner = Array.from(records.values()).find(record => record.mvuCoreId === mvuDependency.id);
                const core = owner?.scripts.get(mvuDependency.id);
                const error = core?.initializationFailed ? mvuInitializationError(owner) : '';
                const state = error ? { phase:'failed', error, canRetry:owner?.mvuLoadState?.canRetry === true } : core?.subscriptionsReady && owner.mvuGlobalInitialized
                    ? { phase:'ready', events:owner.mvuGlobalEvents || {} } : { phase:'pending' };
                return { owner, core, state:{...state,epoch:owner?.mvuEpoch||0} };
            }
            function mvuCompanionAwaitingCore(record) {
                const status = mvuDependencyStatus();
                return Boolean(status?.core && record !== status.owner && !status.core.subscriptionsReady && !status.core.initializationFailed);
            }
            function publishMvuDependencyState(target) {
                const status = mvuDependencyStatus();
                if (!status) return;
                const { owner, state } = status;
                const becameReady = state.phase === 'ready' && mvuReadyOwner !== owner;
                for (const record of target && !becameReady ? [target] : records.values()) if (record !== owner) {
                    // Cancellation is terminal for this realm, including before its
                    // listener/load exists. Replay the control reply, never late ready.
                    if (record.mvuStartCancelled || record.initializationCancelled) {
                        post(record, {type:'dsh-tavern-mvu-start-cancel', error:record.mvuStartCancelled || '脚本初始化已取消'});
                        continue;
                    }
                    const published = owner?.mvuGlobalInitialized && !status.core?.initializationFailed && Array.from(record.scripts.values()).some(script=>script.mvuInitialization?.requiresCore!==false);
                    post(record, { type:'dsh-tavern-mvu-dependency-state', state:published?{phase:'ready',events:owner.mvuGlobalEvents||{},epoch:owner.mvuEpoch||0}:state });
                }
                // Companion execution deadlines run from the moment the core settles.
                for (const record of Array.from(records.values())) if (record.mvuDeferredStage && !mvuCompanionAwaitingCore(record)) resumeCompanionDeadline(record);
                if (state.phase !== 'ready') { if (mvuReadyOwner === owner) mvuReadyOwner = null; return; }
                if (!becameReady) return;
                mvuReadyOwner = owner;
                // Readiness releases live waitGlobalInitialized continuations only.
                // A failed module may already have written or hold unsaved state;
                // neither first readiness nor a core retry authorizes replaying it.
            }
			function mvuDataReady(record) {
                if (!record.mvuStartupAcknowledged) return false;
				return (Array.isArray(record.context && record.context.messages) ? record.context.messages : []).some(function (message) {
					const value = message && message.variables;
					return value && typeof value === "object" && !Array.isArray(value) && value.stat_data !== undefined && value.schema !== undefined;
				});
			}
			function syncMvuDataReadiness(record) {
				const core = record.scripts.get(record.mvuCoreId);
				if (!core || core.initializationFailed || !record.subscriptionsReady) return;
				const ready = mvuDataReady(record);
				if (ready) {
					if (record.mvuDataTimer) hostWindow.clearTimeout(record.mvuDataTimer);
					record.mvuDataTimer = null;
					record.mvuDataError = "";
				} else if (!record.mvuDataTimer && !record.mvuDataError && record.companionsAnnounced) {
					// Waiting for slower companion frames is not a failed initialization: an
					// error here kept the barrier closed, so MVU could never save (Z93).
					const startedAt = now();
					record.mvuProgressAt = startedAt;
					record.mvuDataTimer = hostWindow.setTimeout(function check() {
						const remaining = Math.min(initializationTimeoutMs - (now() - record.mvuProgressAt), initializationTimeoutMs * 4 - (now() - startedAt));
						if (remaining > 0) { record.mvuDataTimer = hostWindow.setTimeout(check, remaining); return; }
						record.mvuDataTimer = null;
						if (records.get(record.id) !== record || mvuDataReady(record)) return;
						record.mvuDataError = "MVU 脚本已加载，但初始变量尚未保存。请导出日志检查开场初始化；刷新页面后可重试。";
						recordMvuLoadDiagnostic(record, { phase: "initialization-timeout", failureStep: "initial-variables", message: record.mvuDataError });
						record.mvuLoadState = { phase: "error", canRetry: false, error: record.mvuDataError };
						onMvuLoadState(record.mvuLoadState);
                        publishInitializationState();
					}, initializationTimeoutMs);
				}
				const phase = ready ? "ready" : record.mvuDataError ? "error" : "evaluating";
				if (!record.mvuLoadState || record.mvuLoadState.phase !== phase) {
					recordMvuLoadDiagnostic(record, { phase: ready ? "initialization-ready" : "initialization-waiting", failureStep: "initial-variables" });
					record.mvuLoadState = { phase: phase, canRetry: false, error: record.mvuDataError || "" };
					onMvuLoadState(record.mvuLoadState);
				}
                publishInitializationState();
			}
            async function awaitRemoteSpEventAttachment(record,eventId) {
                const attached=record.remoteAttached,identity=remoteSpIdentity(record),key=record.id+'\n'+eventId;
                if(!attached)throw Error('SP 原事件没有附着执行者');
                if(closedEventIds.has(key)||pendingEvents.has(key))throw Error('SP 远程事件标识已使用');
                // Keep the original call in the existing event ledger, not a replay queue.
                if(pendingEvents.size>=128)throw Error('SP 等待附着事件容量已满，事件未执行');
                let timer;
                try {
                    await new Promise((resolve,reject)=>{
                        timer=hostWindow.setTimeout(()=>reject(Error('SP 原事件等待附着超时，事件未执行')),91000);
                        pendingEvents.set(key,{record,timer,reject});
                        Promise.resolve(attached).then(resolve,reject);
                    });
                    const current=remoteSpIdentity(record);
                    if(records.get(record.id)!==record||record.remoteDisposed||record.remoteAttached!==attached||current.chatId!==identity.chatId||current.lifecycleRevision!==identity.lifecycleRevision||current.sourceDigest!==identity.sourceDigest||(identity.ownerId&&current.ownerId!==identity.ownerId))throw Object.assign(Error('SP 原事件等待期间身份已变化，事件未执行'),{code:'DSH_TAVERN_RUNTIME_REPLACED'});
                    if(!record.loaded||!record.subscriptionsReady||record.initializationFailed)throw Error('SP 原事件附着未完成，事件未执行');
                } catch(error) {closeEventId(key);throw error;}
                finally {hostWindow.clearTimeout(timer);pendingEvents.delete(key);}
            }
			async function emitToRecord(record, name, args, context, diagnostics, hostEventId, excludedScriptIds, onlyScriptIds, relay, general=false) {
				if (Array.isArray(excludedScriptIds) && Array.from(record.scripts.keys()).every(id => excludedScriptIds.includes(id))) return Promise.resolve(args);
                if(record.remoteOwner&&(!record.loaded||!record.subscriptionsReady)&&!record.initializationFailed){
                    hostEventId=String(hostEventId||'')||'remote-sp-event-'+(++eventSequence);
                    await awaitRemoteSpEventAttachment(record,hostEventId);
                }
                const validationEvent = /^mag_(?:variable_|command_parsed|before_message_update)/.test(String(name)) || Object.values(mvuDependencyStatus()?.owner?.mvuGlobalEvents||{}).includes(String(name)) || name==='MESSAGE_RECEIVED'&&Boolean(record.mvuCoreId)&&!excludedScriptIds?.includes(record.mvuCoreId);
                const blockedCompanion = validationEvent ? mvuCompanionFailure() : '';
                // A durable ordinary journal can acknowledge the other records
                // while persisting this provably unstarted card-core step.
                if(blockedCompanion && name==='MESSAGE_RECEIVED' && record.scripts.get(record.mvuCoreId)?.system==='card-mvu' && String(hostEventId||'').startsWith('journal:') && !Array.isArray(onlyScriptIds) && Array.isArray(diagnostics)){
                    diagnostics.push({kind:'card-mvu-deferred-v1',name:String(name),scriptId:record.mvuCoreId,message:blockedCompanion});
                    return Promise.resolve(args);
                }
                const initializationError = blockedCompanion || mvuInitializationError(record);
				if (initializationError) {
					if (diagnostics) diagnostics.push({ kind: "initialization", name: name, level: "error", ready: false, initializationFailed: true, scriptId: "__dsh_official_mvu__", message: initializationError });
					return Promise.reject(new Error(initializationError));
				}
                const ready=record.loaded&&record.subscriptionsReady&&!record.initializationFailed;
				if (ready && context && typeof context === "object") {
                    if(record.backgroundRemoteSp&&(context.chatId!==record.context.chatId||Number(context.lifecycleRevision||0)!==Number(record.context.lifecycleRevision||0)))throw Error('SP 后台事件对话身份已变化，事件未执行');
					record.context = decorateHelperContext(context, record.context);
					post(record, { type: "dsh-tavern-helper-context", context: record.context });
				}
                // A refresh may change the subscription list or require manual recovery.
                if(record.backgroundRemoteSp&&record.remoteRefreshing)await record.remoteRefreshing;
				if (diagnostics) diagnostics.push({ kind: "dispatch", name: name, ready: record.subscriptionsReady, initializationFailed: record.initializationFailed, subscribed: record.subscriptions.has(String(name)) });
                if(record.backgroundRemoteSp){
                    if(!ready||record.initializationWorkFailed||record.initializationCancelled)throw Error(record.initializationWorkError||'SP 后台附着未完成，事件未执行');
                    if(records.get(record.id)!==record||record.remoteDisposed||!record.remoteIdentity?.ownerId||!record.remoteIdentity.capability)throw Error('SP 后台连接已失效，事件未执行');
                }
				if (!ready) return Promise.resolve(args);
				const coreStartup = Boolean(record.mvuCoreId && name === "CHAT_CHANGED" && hostEventId === "startup:"+record.token && record.initializationWorkPending && args[0] && args[0] === record.context.chatId && onlyScriptIds?.includes(record.mvuCoreId));
                // Card-provided cores may initialize during module evaluation without a chat listener.
                if (!record.subscriptions.has(String(name))) {
                    if (coreStartup && record.scripts.get(record.mvuCoreId)?.system === "card-mvu") {
                        record.mvuStartupAcknowledged = true;
                        syncMvuDataReadiness(record);
                    }
                    return Promise.resolve(args);
                }
                if(record.remoteOwner){
                    if(record.remoteSaveRecoveryRequired||record.remoteCacheRetry&&(!record.backgroundRemoteSp||!general))throw Error('SP 查看缓存尚未恢复，事件未执行');
                    const eventId=String(hostEventId||'')||'remote-sp-event-'+(++eventSequence),pendingKey=record.id+'\n'+eventId;
                    if(closedEventIds.has(pendingKey)||pendingEvents.has(pendingKey))return Promise.reject(Error('SP 远程事件标识已使用'));
                    const delivery=new Promise((resolve,reject)=>{
                        const timer=hostWindow.setTimeout(()=>reject(Error('SP 远程事件完成回执超时，工作状态请检查恢复记录')),Math.max(eventTimeoutMs,91000));
                        pendingEvents.set(pendingKey,{record,timer,reject});
                        // The persistent owner synchronizes its own full Helper context.
                        remoteSpRequest(record,'emitTavernSpOwner',{eventId,name,args,excludedScriptIds,onlyScriptIds,reentrantParentId:relay?.ancestors.findLast(item=>item.record===record)?.eventId,displayedMessage:record.displayTarget?.identity}).then(resolve,reject);
                    });
                    return delivery.then(result=>{
                        if(result?.completed!==true||!Array.isArray(result.args))throw Error('SP 原事件完成回执未获确认');
                        if(Array.isArray(diagnostics)&&Array.isArray(result.diagnostics))diagnostics.push(...result.diagnostics);
                        return result.args;
                    }).finally(()=>{const pending=pendingEvents.get(pendingKey);if(pending)hostWindow.clearTimeout(pending.timer);pendingEvents.delete(pendingKey);closeEventId(pendingKey);});
                }
				const eventId = String(hostEventId || "") || "host-event-" + (++eventSequence);
                const pendingKey = record.id + "\n" + eventId;
				if(closedEventIds.has(pendingKey))return Promise.reject(new Error('脚本事件标识已使用，请为新的尝试使用新标识'));
				const startedAt = now(),pendingTimeoutMs=record.scripts.has("extension-sp-database")?Math.max(eventTimeoutMs,91000):eventTimeoutMs;
				let displayPending;
				const delivery = new Promise(function (resolve, reject) {
					const timer = hostWindow.setTimeout(function check() {
						const pending = pendingEvents.get(pendingKey);
						if (!pending) return;
						// Issued host RPCs can outlive the idle deadline; the hard total limit still bounds stalled work.
						const remaining = Math.min(record.rpcInFlight > 0 ? pendingTimeoutMs : pendingTimeoutMs - (now() - pending.progressAt), pendingTimeoutMs * 4 - (now() - startedAt));
						if (remaining > 0) { pending.timer = hostWindow.setTimeout(check, remaining); return; }
						pendingEvents.delete(pendingKey);
						closeEventId(pendingKey);
						const script = pending && record.scripts.get(String(pending.activeScriptId || ""));
						const source = script ? "人物卡脚本「" + script.name + "」" : "人物卡脚本「" + record.name + "」";
						const error = new Error((script ? "人物卡脚本「" + script.name + "」" : "共享脚本沙箱") + "处理事件「" + String(name) + "」超时（" + String(now() - startedAt) + "ms）");
						const timeoutKey = record.id + "\n" + String(name);
						if (!reportedEventTimeouts.has(timeoutKey)) {
							reportedEventTimeouts.add(timeoutKey);
							reportError(source, error);
						}
						reject(error);
					}, eventTimeoutMs);
					const pending = { record: record, coreStartup, resolve: resolve, reject: reject, timer: timer, progressAt: startedAt, name: String(name), activeScriptId: "", diagnostics: diagnostics, rootEventId: relay ? relay.rootEventId : eventId, ancestors: relay?.ancestors || [], displayTarget:relay?.displayTarget || record.displayTarget, displayCurrent:relay?.displayCurrent || record.displayCurrent };
                    pendingEvents.set(pendingKey,pending);if(pending.displayTarget)displayPending=pending;
					// The official updater reads the command asynchronously. Ordinary view refreshes
                    // may update variables and other rows while this event is in flight.
                    const row = name === "MESSAGE_RECEIVED" && eventId.startsWith("mvu:") && onlyScriptIds?.includes(record.mvuCoreId) ? context?.messages?.[args[0]] : null;
                    const baseline = row && context.messages[context.dshMvuBaselineId];
                    post(record, { type: "dsh-tavern-helper-event", eventId: eventId, name: name, args: clone(args), ...(row ? {mvuMessage:{id:row.message_id,swipe:Number(row.swipe_id||0),text:row.message,baselineId:baseline?.message_id,baselineSwipe:Number(baseline?.swipe_id||0),baseline:baseline?.variables}} : {}), excludedScriptIds:clone(excludedScriptIds||[]),onlyScriptIds:clone(onlyScriptIds||null), reentrantParentId: relay?.ancestors.findLast(item => item.record === record)?.eventId });
				});
                // A failed callback or destroyed iframe can finish before an
                // accepted save. Keep its Host work busy until those receipts exit.
                return delivery.finally(async()=>{if(displayPending)while(displayPending.writes?.size)await Promise.all([...displayPending.writes]);});
			}
			async function emit(name, args, context, diagnostics, hostEventId, excludedScriptIds, onlyScriptIds, workContract) {
				let current = clone(Array.isArray(args) ? args : []);
                // Fence the whole settlement before any record/listener can run.
                // This is scheduling unavailability, not rejected variable data.
                const settlement = String(hostEventId || '').startsWith('card-mvu:') || String(hostEventId || '').startsWith('mvu:') || name !== 'CHAT_CHANGED' && Array.isArray(onlyScriptIds) && onlyScriptIds.includes('__dsh_official_mvu__');
                const cardSettlement=String(hostEventId||'').startsWith('card-mvu:');
                const cardTargets=cardSettlement&&Array.isArray(onlyScriptIds)?[...records.values()].filter(record=>record.mvuCoreId===onlyScriptIds[0]&&record.scripts.get(record.mvuCoreId)?.system==='card-mvu'):[];
                if(cardSettlement&&workContract&&cardTargets.length===1){
                    const target=cardTargets[0],expected=workContract.expectedCardMvu,actual=context?.cardMvuWorkIdentity;
                    let stale=Number(target.context?.lifecycleRevision||0)!==Number(workContract.lifecycleRevision)
                        || context&&Number(context.lifecycleRevision||0)!==Number(workContract.lifecycleRevision);
                    if(expected){
                        const source=target.scriptSources.find(script=>script.id===expected.coreId),message=context?.messages?.[expected.targetView?.messageId];
                        stale ||= expected.version!==1 || expected.coreId!==target.mvuCoreId || Number(current[0])!==expected.targetView?.messageId
                            || !source || String(source.sourceDigest||source.mvuSourceDigest||'')!==expected.sourceDigest
                            || !actual || ['chatId','branchId','targetStamp','lifecycleRevision'].some(key=>actual[key]!==expected[key])
                            || !message || String(message.message||'')!==expected.targetView?.message
                            || Number(message.swipe_id||0)!==expected.targetView?.swipeId || String(message.role||'')!==expected.targetView?.role;
                    }
                    if(stale){
                        diagnostics?.push({kind:'card-mvu-stale-v1',ready:false,message:'卡核心待办目标、来源或生命周期已变化'});
                        throw new Error('卡核心待办目标、来源或生命周期已变化');
                    }
                }
                const missingCard=cardSettlement&&(!Array.isArray(onlyScriptIds)||onlyScriptIds.length!==1||cardTargets.length!==1||!cardTargets[0].loaded||!cardTargets[0].subscriptionsReady||cardTargets[0].initializationFailed);
                const blocked = missingCard ? '卡核心待办执行者尚未就绪' : settlement && mvuCompanionFailure();
                if (blocked) {
                    diagnostics?.push({kind:'mvu-validation-deferred',ready:false,message:blocked});
                    throw Object.assign(new Error(blocked),{code:'DSH_MVU_VALIDATION_PENDING'});
                }
				const general = workContract?.general === true && !settlement && !cardSettlement;
                let remoteInitializationError;
				if(!general && !Array.isArray(onlyScriptIds) && [...records.values()].some(record=>!record.backgroundRemoteSp&&(!record.loaded||!record.subscriptionsReady)) && ![...records.values()].some(record=>record.initializationFailed||mvuInitializationError(record)))return current;
				for (const record of records.values()) {
					if(Array.isArray(onlyScriptIds)&&!onlyScriptIds.some(id=>record.scripts.has(String(id))))continue;
					// R8 1.5: an ordinary event passes over a core that is not usable instead of
					// failing for the ready scripts; a card core keeps its step for the resume.
					if(general && record.mvuCoreId && record.scripts.has(record.mvuCoreId) && !excludedScriptIds?.includes(record.mvuCoreId) && (mvuInitializationError(record) || !record.subscriptionsReady || record.initializationFailed)){
						if(name==="MESSAGE_RECEIVED" && record.scripts.get(record.mvuCoreId)?.system==="card-mvu" && String(hostEventId||"").startsWith("journal:") && Array.isArray(diagnostics))diagnostics.push({kind:"card-mvu-deferred-v1",name:String(name),scriptId:record.mvuCoreId,message:"卡核心尚未就绪，变量结算延后"});
						continue;
					}
					try { current = await emitToRecord(record, name, current, context, diagnostics, hostEventId, excludedScriptIds, onlyScriptIds, undefined, general); }
                    catch(error){
                        // A failed attach has no SP delivery receipt. Let other ordinary
                        // listeners run once, then fail the original host event.
                        if(general&&record.backgroundRemoteSp&&record.initializationWorkFailed){remoteInitializationError=error;continue;}
                        if(record.remoteOwner&&record.remoteIdentity){
                            const later=[...records.values()].slice([...records.values()].indexOf(record)+1);
                            const outstanding=later.some(next=>next.loaded&&next.subscriptionsReady&&!next.initializationFailed&&next.subscriptions.has(String(name))&&(!Array.isArray(onlyScriptIds)||onlyScriptIds.some(id=>next.scripts.has(String(id))))&&(!Array.isArray(excludedScriptIds)||![...next.scripts.keys()].every(id=>excludedScriptIds.includes(id))));
                            if(!outstanding)error.dshSpSaveRecoveryBoundary={eventId:String(hostEventId||''),ownerId:record.remoteIdentity.ownerId,allOtherRecipientsComplete:true};
                        }
                        throw error;
                    }
				}
                if(remoteInitializationError)throw remoteInitializationError;
				return current;
			}
			function clear() {
                const retiringRecords=new Set(records.values());
                for(const item of worldbookRefreshes.values())hostWindow.clearTimeout(item.timer);worldbookRefreshes.clear();
                if (releaseHostComposer) { releaseHostComposer(); releaseHostComposer = null; }
                if (releaseSlashComposer) { releaseSlashComposer(); releaseSlashComposer = null; }
                requestedUi.clear(); sourceRequests.clear();
                mvuDependency = null; mvuReadyOwner = null; mvuStoppedScope = null;
				for(const record of retiringRecords)if(records.get(record.id)===record)removeRecord(record.id,retiringRecords);
                if (gameArtifacts) { gameArtifacts.scope.dispose(); gameArtifacts = null; }
				if (scriptWindow) scriptWindow.dispose(); scriptWindow = null;
                for(const container of uiRoots.values()) container.remove(); uiRoots.clear();
				root = null;
				previous = null;
                helperContextMemo = null;
				readinessKey = "";
				announcedReadinessKey = "";
				closedEventIds.clear();
				closedEventOrder.length = 0;
				onMvuLoadState(null);
                publishInitializationState();
			}
			function recordMvuLoadDiagnostic(record, diagnostic) {
				try {
					if ((record.mvuDiagnosticCount || 0) >= 80) return;
					if (!diagnostic || typeof diagnostic.phase !== "string" || JSON.stringify(diagnostic).length > 12000) return;
					record.mvuDiagnosticCount = (record.mvuDiagnosticCount || 0) + 1;
					if (diagnostic.loadId) record.mvuLoadId = String(diagnostic.loadId).slice(0, 100);
					const ua = String(hostWindow.navigator && hostWindow.navigator.userAgent || "");
					const browser = (ua.match(/\b(?:Edg|Chrome|HeadlessChrome|CriOS|Firefox|FxiOS|Version|AppleWebKit)\/[\d.]+/g) || []).join(" ").slice(0, 120);
					const platform = /Windows/i.test(ua) ? "Windows" : /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Macintosh/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "unknown";
					const data = Object.assign({}, record.mvuVersionSelection || {}, diagnostic, { kind: record.mvuCoreId ? "mvu-load" : "script-load", scriptName: Array.from(record.scripts.values()).map(s=>s.name).join("、").slice(0,200), stage: record.initializationStage||"bootstrap", loadId: record.mvuLoadId || "", browser: browser, platform: platform, runtimeMode: record.trustedCardMode ? "trusted" : "sandbox" });
					Promise.resolve(invoke("recordMvuRuntimeDiagnostic", { diagnostic: data }, record.sessionId)).catch(function () {});
				} catch (_) {}
			}
			function initializationProgress(record, stage) {
                if(record.initializationFailed)return;
                if(stage==='mvu-gate'||stage==='mvu-gate-attempt'){if(record.initializationTimer)hostWindow.clearTimeout(record.initializationTimer);record.initializationTimer=null;record.initializationStage='mvu-gate';record.mvuFirstStartWaiting=true;record.mvuGateAttempt=stage==='mvu-gate-attempt';return;}
                if(stage==='module'&&record.mvuFirstStartWaiting){record.mvuFirstStartWaiting=false;record.initializationStage=stage;record.mvuDeferredStage='';armInitializationStage(record,stage,initializationAllowance(record,stage));return;}
                if(record.subscriptionsReady || record.initializationFailed || (record.mvuLoadState && !record.scripts.get(record.mvuCoreId)?.subscriptionsReady) || !['dependencies','source','module'].includes(stage))return;
                if(record.initializationTimer)hostWindow.clearTimeout(record.initializationTimer);
                record.initializationTimer=null;
                record.initializationStage=stage;
                record.mvuDeferredStage='';
                // A companion may legitimately await the MVU core while it downloads;
                // its execution deadline starts once the core is ready or failed.
                if(stage==='module'&&mvuCompanionAwaitingCore(record)){record.mvuDeferredStage=stage;return;}
                armInitializationStage(record,stage,Math.max(1,Math.min(initializationAllowance(record,stage),120000-(Date.now()-record.startedAt))));
            }
            function initializationAllowance(record,stage){
                const configured=options&&options.initializationTimeoutMs;
                return configured?initializationTimeoutMs:stage==='module'?(record.uiKind?.startsWith('extension-')?120000:30000):60000;
            }
            function armInitializationStage(record,stage,remaining){
                record.initializationTimer=hostWindow.setTimeout(()=>settleInitialization(record,new Error('初始化超时（'+remaining+'ms，'+({dependencies:'加载基础依赖',source:'读取脚本',module:'执行脚本'}[stage])+'）')),remaining);
            }
            function resumeCompanionDeadline(record){
                const stage=record.mvuDeferredStage;record.mvuDeferredStage='';
                if(records.get(record.id)!==record||record.subscriptionsReady||record.initializationFailed||record.initializationTimer)return;
                armInitializationStage(record,stage,initializationAllowance(record,stage));
            }
            function remoteSpIdentity(record){return {ownerId:record.remoteIdentity?.ownerId,capability:record.remoteIdentity?.capability,chatId:record.context.chatId,lifecycleRevision:Number(record.context.lifecycleRevision||0),sourceDigest:record.scriptSources[0].sourceDigest||record.scriptSources[0].content};}
            async function readInitialDatabaseSource(record,provider,args,assertCurrent){
                const scope=record.initialDatabaseScope,attachment=provider.remoteAttached;
                delete record.initialDatabaseScope;
                const receipt=await attachment;
                function check(){
                    assertCurrent();
                    for(const target of [record,provider]){
                        if(records.get(target.id)!==target||target.sessionId!==activeSessionId||target.initializationCancelled||
                            target.initializationFailed||target.initializationWorkFailed||target.context.chatId!==scope.chatId||
                            (target.context.branchId||'')!==scope.branchId||Number(target.context.lifecycleRevision||0)!==scope.lifecycleRevision)
                            throw Error('脚本初始化已失效，原数据库快照未交付');
                    }
                    if(record.initializationStage!=='source'||record.subscriptionsReady||provider.remoteAttached!==attachment||
                        provider.remoteDisposed||provider.remoteCacheRetry||provider.remoteSaveRecoveryRequired||provider.databaseReady!==true||
                        validateRemoteSpReceipt(provider,receipt))throw Error('原数据库连接已失效，脚本未启动');
                }
                check();
                // Neither the attachment nor its chat-specific result belongs
                // in the immutable source cache. Keep the original read lane.
                const result=await invoke('getTavernScriptResource',{...args,initialScriptDatabase:{...scope,...remoteSpIdentity(provider)}},record.sessionId);
                check();
                if(!result.initialScriptDatabase?.database)throw Error('原数据库快照回执缺失');
                return result;
            }
            async function remoteSpRequest(record,method,args={}){
                if(records.get(record.id)!==record||record.remoteDisposed)throw Object.assign(Error('SP 界面已退出，操作未完成'),{code:'DSH_TAVERN_RUNTIME_REPLACED'});
                const expected=remoteSpIdentity(record),controller=new hostWindow.AbortController();
                (record.remoteControllers||=new Set()).add(controller);
                let timer,abort,result;
                const nativeDialogBudget=method==='attachTavernSpOwner'||method==='commandTavernSpOwner'&&args.operation?.kind==='ui'&&['input','open'].includes(args.operation.command?.operation);
                if(record.backgroundRemoteSp)timer=hostWindow.setTimeout(()=>controller.abort(Error('SP 后台请求回执超时，操作结果未确认')),91000);
                else if(nativeDialogBudget){let remaining=91000,last=now();const check=()=>{const at=now();if(!record.remoteNativeDialogPending)remaining-=Math.max(0,at-last);last=at;if(remaining<=0){controller.abort();return}timer=hostWindow.setTimeout(check,Math.min(1000,remaining))};check()}else timer=hostWindow.setTimeout(()=>controller.abort(),91000);
                try{
                    const request=invoke(method,{...args,...expected},record.sessionId,{signal:controller.signal});
                    // The background bridge ignores the signal. Bound the local wait
                    // without assuming the owner stopped or retrying its work.
                    if(record.backgroundRemoteSp){
                        const cancelled=new Promise((_,reject)=>{
                            abort=()=>reject(controller.signal.reason);
                            if(controller.signal.aborted)abort();
                            else controller.signal.addEventListener('abort',abort,{once:true});
                        });
                        result=await Promise.race([request,cancelled]);
                    }else result=await request;
                }finally{
                    if(abort)controller.signal.removeEventListener('abort',abort);
                    hostWindow.clearTimeout(timer);record.remoteControllers?.delete(controller);
                }
                const current=remoteSpIdentity(record);
                if(records.get(record.id)!==record||record.remoteDisposed||current.chatId!==expected.chatId||current.lifecycleRevision!==expected.lifecycleRevision||current.sourceDigest!==expected.sourceDigest||current.ownerId!==expected.ownerId||current.capability!==expected.capability)throw Object.assign(Error('SP 对话身份已变化'),{code:'DSH_TAVERN_RUNTIME_REPLACED'});
                return result;
            }
            async function retryRemoteSpSave(record){
                if(record.remoteRetryPending)return record.remoteRetryPending;
                if(record.remoteSaveRecoveryRequired&&!record.remoteSaveRecovered)throw Error(record.remoteCacheRetry?'SP 正在重新连接原实例':'SP 保存已确认，正在重新连接原实例');
                record.remoteRetryPending=(async()=>{
                    const recheck=record.remoteCacheRecheck;
                    if(!record.remoteSaveUnconfirmed){
                        try{
                            const reply=await remoteSpRequest(record,'commandTavernSpOwner',{operation:{kind:'retry-save'}});
                            if(reply?.completed!==true||reply.result?.saved!==true)throw Error('SP 仅保存恢复未获确认');
                            record.remoteSaveRecovered?.();return reply.result;
                        }catch(error){
                            if(!recheck)throw error;
                            record.remoteSaveUnconfirmed={error};
                        }
                    }
                    // A lost reply never authorizes replay. While even the read is
                    // uncertain the next click can only inspect this attachment.
                    const {error}=record.remoteSaveUnconfirmed;
                    let state;
                    try{state=await recheck();}
                    catch(checkError){reportError('SP 查看缓存状态复核',checkError);throw error;}
                    delete record.remoteSaveUnconfirmed;
                    if(!state)throw error;
                    record.remoteSaveRecovered({...state,cacheReconnected:true});
                    return {cacheAvailable:true};
                })();
                try{return await record.remoteRetryPending;}finally{delete record.remoteRetryPending;}
            }
            async function remoteSpCommand(record,operation,delivery){
                await record.remoteAttached;
                if((record.remoteSaveRecoveryRequired||record.remoteCacheRetry)&&operation.operation?.kind!=='zero-stop')throw Object.assign(Error('SP 保存尚未恢复，操作未发送'),{code:'SP_DATABASE_NOT_EXECUTED',notExecuted:true});
                if(delivery&&!delivery.begin())throw Object.assign(Error('数据库调用已取消或失效，操作未发送'),{code:'SP_DATABASE_NOT_EXECUTED',notExecuted:true});
                const reply=await remoteSpRequest(record,'commandTavernSpOwner',{operation});
                if(reply?.completed!==true)throw Error('SP 原API操作完成回执未获确认');
                if(reply.context)record.context=decorateHelperContext(reply.context,record.context);
                reportMutation(record.sessionId,'commandTavernSpOwner',reply);
                return reply.result;
            }
            function applyRemoteSpState(record,result){
                const cacheRetry=validateRemoteSpReceipt(record,result);
                if(cacheRetry&&!record.backgroundRemoteSp)throw Error('SP 查看缓存尚未恢复');
                record.remoteCacheRetry=cacheRetry;
                record.remoteSyncedContextRevision=typeof result.contextRevision==='string'?result.contextRevision:'';
                record.loaded=result.loaded;record.subscriptionsReady=result.subscriptionsReady;
                record.subscriptions=new Set(result.subscriptions.map(String));
                for(const script of record.scripts.values()){script.loaded=result.loaded;script.subscriptionsReady=result.subscriptionsReady;script.subscriptions=record.subscriptions;}
                databaseProviders.receive(record,{type:'dsh-tavern-original-database-ready',ready:!cacheRetry,names:cacheRetry?[]:result.databaseTemplates||[]});
                record.remoteSurface?.sync?.(result);
            }
            function validateRemoteSpReceipt(record,result){
                const expected=remoteSpIdentity(record),cacheRetry=result?.cacheRetryAvailable===true;
                if(result?.dialogRecoveryRequired||result?.recoveryRequired&&!cacheRetry)throw Error(result.error||'SP 需要打开游戏界面确认或恢复保存，后台不能代为处理');
                if(!expected.ownerId||result?.ownerId!==expected.ownerId)throw Error('SP 持久执行者已替换，请重新打开界面');
                if(!expected.capability||result.capability!==expected.capability||result.chatId!==expected.chatId||result.sourceDigest!==expected.sourceDigest||
                    result.lifecycleRevision!==expected.lifecycleRevision||result.composerEpoch!==record.remoteComposerEpoch||result.initializationFailed||result.actualInitializationError||result.quarantined)throw Error('SP 附着身份或初始化状态无效');
                if(result.loaded!==true||result.subscriptionsReady!==true||!Array.isArray(result.subscriptions)||
                    !cacheRetry&&(result.ready!==true||result.databaseReady===false))
                    throw Error('SP 持久执行者初始化回执不完整');
                if(cacheRetry&&(result.recoveryRequired!==true||result.ready!==false||result.databaseReady!==false||result.quarantined!==false||
                    !result.subscriptions.length||result.subscriptions.some(name=>typeof name!=='string'||!name)))
                    throw Error('SP 查看缓存恢复回执不完整');
                return cacheRetry;
            }
            async function recoverRemoteSp(record,result,dialogAnswersBeforeAttach,current){
                const reattach=()=>remoteSpRequest(record,'attachTavernSpOwner');
                while(result?.recoveryRequired===true||result?.dialogRecoveryRequired===true){
                    if(result.cacheRetryAvailable===true)validateRemoteSpReceipt(record,result);
                    record.remoteUiReady=false;
                    record.remoteSaveRecoveryRequired=result.recoveryRequired===true;
                    record.remoteCacheRetry=result.cacheRetryAvailable===true;
                    if(record.remoteCacheRetry&&record.remoteRecoveryTimer)hostWindow.clearTimeout(record.remoteRecoveryTimer);
                    if(record.remoteCacheRetry)databaseProviders.receive(record,{type:'dsh-tavern-original-database-ready',ready:false,names:[]});
                    record.remoteSurface.sync?.(result);openRecordUi(record);
                    let checked;
                    if(result.dialogRecoveryRequired===true){
                        if((record.remoteDialogAnswers||0)===dialogAnswersBeforeAttach)await new Promise((resolve,reject)=>{record.remoteDialogRecovered=resolve;record.remoteDialogRecoveryReject=reject;});
                    }else{
                        if(record.remoteCacheRetry)record.remoteCacheRecheck=async()=>{
                            if(!current())throw Error('SP 缓存恢复界面已退出');
                            const state=await reattach();
                            if(!current()||!result.executionOwner||['executionOwner','ownerId','capability','composerEpoch','chatId','sourceDigest','lifecycleRevision'].some(key=>state?.[key]!==result[key]))throw Error('SP 缓存恢复执行者已变化');
                            if(validateRemoteSpReceipt(record,state))return null;
                            if(state.databaseReady!==true||!state.subscriptions.length||state.subscriptions.some(name=>typeof name!=='string'||!name))throw Error('SP 缓存就绪回执不完整');
                            return state;
                        };
                        checked=await new Promise((resolve,reject)=>{record.remoteSaveRecovered=resolve;record.remoteSaveRecoveryReject=reject;});
                        delete record.remoteCacheRecheck;
                    }
                    delete record.remoteSaveRecovered;delete record.remoteSaveRecoveryReject;delete record.remoteDialogRecovered;delete record.remoteDialogRecoveryReject;
                    if(!current()||!record.remoteCacheRetry&&!remoteSpViewerCurrent(record))throw Error('SP 保存恢复界面已退出');
                    dialogAnswersBeforeAttach=record.remoteDialogAnswers||0;
                    result=checked||await reattach();
                    if(!current())throw Error('SP 保存恢复界面已退出');
                }
                return result;
            }
            function refreshRemoteSp(record){
                if(records.get(record.id)!==record||record.remoteDisposed||record.sessionId!==activeSessionId||record.initializationCancelled||record.initializationFailed||record.initializationWorkFailed||record.scripts.get('extension-sp-database')?.initializationFailed)return;
                record.remoteRefreshRequested=true;
                if(record.remoteAttachmentPending||record.remoteRefreshing)return;
                const attachment=record.remoteAttached,identity=remoteSpIdentity(record),sessionId=record.sessionId;
                const current=()=>records.get(record.id)===record&&!record.remoteDisposed&&record.sessionId===sessionId&&activeSessionId===sessionId&&!record.initializationCancelled&&!record.initializationFailed&&!record.initializationWorkFailed&&!record.scripts.get('extension-sp-database')?.initializationFailed&&record.remoteAttached===attachment&&record.context.chatId===identity.chatId&&Number(record.context.lifecycleRevision||0)===identity.lifecycleRevision&&remoteSpIdentity(record).sourceDigest===identity.sourceDigest&&record.remoteIdentity?.ownerId===identity.ownerId&&record.remoteIdentity?.capability===identity.capability;
                record.remoteRefreshing=(async()=>{
                    await attachment;
                    while(record.remoteRefreshRequested&&current()){
                        record.remoteRefreshRequested=false;
                        const expectedContextRevision=record.context?.contextRevision;
                        if(expectedContextRevision&&record.remoteSyncedContextRevision===expectedContextRevision)continue;
                        // attach refreshes the authoritative owner view; it does not
                        // initialize a second realm or re-emit CHAT_CHANGED.
                        const dialogAnswers=record.remoteDialogAnswers||0;
                        let result=await remoteSpRequest(record,'attachTavernSpOwner',{refresh:true,...(typeof expectedContextRevision==='string'&&expectedContextRevision?{expectedContextRevision}:{})});
                        if(!current())return;
                        const recovering=!record.backgroundRemoteSp&&result?.cacheRetryAvailable===true&&result.recoveryRequired===true;
                        if(recovering){
                            result=await recoverRemoteSp(record,result,dialogAnswers,current);
                            if(!current())return;
                        }
                        applyRemoteSpState(record,result);
                        if(recovering){
                            record.remoteSaveRecoveryRequired=false;record.remoteUiReady=true;
                            if(record.window&&!record.container.hidden)openRecordUi(record);
                        }
                    }
                })().catch(error=>{if(current()){record.initializationWorkFailed=true;record.initializationWorkError=String(error?.message||error);reportError('SP 执行者状态同步',error);publishInitializationState();}}).finally(()=>{record.remoteRefreshing=null;if(record.remoteRefreshRequested&&current())refreshRemoteSp(record);});
            }
            function remoteSpViewerCurrent(record){return records.get(record.id)===record&&!record.remoteDisposed&&record.sessionId===activeSessionId&&options?.background!==true&&hostDocument.visibilityState!=='hidden';}
            function startRemoteSpSurfaceRequests(record){
                record.remoteSurfaceRequests=new Map();
                const receive=async()=>{
                    if(records.get(record.id)!==record||record.remoteDisposed)return;
                    try{
                        if(!remoteSpViewerCurrent(record))return;
                        const response=await remoteSpRequest(record,'getTavernSpSurfaceRequests');
                        if(!Array.isArray(response.requests)||response.requests.length>32)throw Error('SP 前端表面请求批次无效');
                        for(const request of response.requests){
                            if(typeof request?.id!=='string'||!request.id)throw Error('SP 前端表面请求标识无效');
                            let entry=record.remoteSurfaceRequests.get(request.id);
                            if(['composer','slash'].includes(request.operation?.kind)){
                                const acknowledge=async entry=>{
                                    if(entry.acknowledging||entry.acknowledged)return;entry.acknowledging=true;
                                    try{await remoteSpRequest(record,'completeTavernSpSurfaceRequest',{id:entry.id,...request.composerEpoch!==undefined?{composerEpoch:request.composerEpoch}:{},...entry.error?{error:entry.error}:{result:entry.result}});entry.acknowledged=true}
                                    catch(error){if(!record.remoteDisposed)reportError('SP 原输入操作回执',error)}finally{entry.acknowledging=false}
                                };
                                if(entry){if(entry.settled)void acknowledge(entry);continue;}
                                entry={id:request.id};record.remoteSurfaceRequests.set(request.id,entry);
                                // A long /trigger must not block polling or the return
                                // events/composer operations needed by that generation.
                                void (async()=>{
                                    try{
                                        if(!remoteSpViewerCurrent(record)||Number(request.lifecycleRevision)!==Number(record.context.lifecycleRevision||0))throw Error('SP 前端输入归属已变化');
                                        const operation=request.operation,input=migrationHost.composerInput(record.sessionId);
                                        if(operation.kind==='slash'){
                                            assertTavernFrameSlash(operation.line,record.trustedCardMode);
                                            entry.result=await migrationHost.executeSlash(String(operation.line||''),record.sessionId);
                                        }else{
                                            const composerEpoch=record.remoteComposer.snapshot().composerEpoch;
                                            if(request.composerEpoch!==composerEpoch||(operation.operation?.expectedComposerEpoch!==undefined&&operation.operation.expectedComposerEpoch!==composerEpoch))throw Error('SP 输入连接代次已变化，旧请求未执行');
                                            if(operation.operation?.kind!=='read'&&operation.operation?.expectedRevision!==undefined&&operation.operation.expectedRevision!==record.remoteComposer.snapshot().revision)throw Error('输入框版本已变化，草稿已保留');
                                            entry.result=await performTavernComposerOperation(input,operation.operation,{revision:()=>record.remoteComposer.snapshot().revision,running:migrationHost.composerRunning(record.sessionId),stop:()=>migrationHost.stopComposer(record.sessionId)});
                                            entry.result={...entry.result,attached:true,composerEpoch};
                                        }
                                    }catch(error){entry.error=String(error?.message||error);}
                                    entry.settled=true;await acknowledge(entry);
                                })();
                                continue;
                            }
                            if(!entry){
                                entry={id:request.id};record.remoteSurfaceRequests.set(request.id,entry);
                                try{
                                    if(!remoteSpViewerCurrent(record)||Number(request.lifecycleRevision)!==Number(record.context.lifecycleRevision||0))throw Error('SP 前端表面已退出或生命周期已变化');
                                    const operation=request.operation;
                                    if(!operation||!['mount','bind','publish','unbind','dispose'].includes(operation.kind))throw Error('SP 前端表面操作无效');
                                    const scope={sessionId:record.sessionId,chatId:record.context.chatId,lifecycleRevision:Number(record.context.lifecycleRevision||0)};
                                    entry.result=tavernSpLiveSurfaces.command(scope,operation,async(method,query)=>{
                                        const reply=await remoteSpRequest(record,'commandTavernSpOwner',{operation:{kind:'database-command',operation:{kind:'zero-read',method,query}}});
                                        if(reply?.completed!==true)throw Error('SP 实时读取完成回执未确认');return reply.result;
                                    },ready=>{
                                        if(remoteSpViewerCurrent(record))void remoteSpRequest(record,'commandTavernSpOwner',{operation:{kind:'game-state',ready}}).then(reply=>{if(reply?.completed!==true)throw Error('SP 游戏表面回执未确认');}).catch(error=>{
                                            if((records.get(record.id)!==record||record.remoteDisposed)&&(error?.name==='AbortError'||error?.code==='DSH_TAVERN_RUNTIME_REPLACED'))return;
                                            reportError('SP 游戏表面回执',error);
                                        });
                                    });
                                    record.spZeroLayerViewActive=!['dispose','unbind'].includes(operation.kind);
                                }catch(error){entry.error=String(error?.message||error);}
                            }
                            entry.settled=true;
                            await remoteSpRequest(record,'completeTavernSpSurfaceRequest',{id:entry.id,...entry.error?{error:entry.error}:{result:entry.result}});
                            entry.acknowledged=true;
                            while(record.remoteSurfaceRequests.size>256){const first=record.remoteSurfaceRequests.keys().next().value;if(!record.remoteSurfaceRequests.get(first)?.acknowledged)break;record.remoteSurfaceRequests.delete(first);}
                        }
                    }catch(error){if(records.get(record.id)===record&&!record.remoteDisposed)reportError('SP 真实游戏表面',error);}
                    finally{if(records.get(record.id)===record&&!record.remoteDisposed)record.remoteSurfaceTimer=hostWindow.setTimeout(receive,500);}
                };
                record.remoteSurfaceTimer=hostWindow.setTimeout(receive,0);
            }
            function attachRemoteSp(record){
                record.remoteAttachmentPending=true;
                record.remoteAttached=(async()=>{
                    // A cold logical game can mount its real surface while the
                    // original's initialization is still awaiting that mount.
                    // Observation capability is not a loaded/ready receipt.
                    const prepared=await remoteSpRequest(record,'prepareTavernSpOwner');
                    if(!prepared?.ownerId||typeof prepared.capability!=='string'||!prepared.capability||!Number.isSafeInteger(prepared.composerEpoch)||prepared.composerEpoch<1||prepared.sourceDigest!==remoteSpIdentity(record).sourceDigest||Number(prepared.lifecycleRevision)!==Number(record.context.lifecycleRevision||0))throw Error('SP 持久执行者观察连接身份无效');
                    record.remoteIdentity={ownerId:prepared.ownerId,capability:prepared.capability};
                    record.remoteComposerEpoch=prepared.composerEpoch;
                    if(!record.backgroundRemoteSp){
                        if(typeof createTavernSpRemoteSurface!=='function')throw Error('SP 原界面代理尚未载入');
                        const recoveryCommand=async operation=>{
                            if(operation?.kind==='ui'&&['recover','dialog','files','close'].includes(operation.command?.operation)){
                                const reply=await remoteSpRequest(record,'commandTavernSpOwner',{operation});if(reply?.completed!==true)throw Error('SP 恢复界面回执未确认');if(operation.command?.operation==='dialog'&&reply.result?.delivered===true){record.remoteDialogAnswers=(record.remoteDialogAnswers||0)+1;record.remoteDialogRecovered?.();}return reply.result;
                            }
                            return remoteSpCommand(record,operation);
                        };
                        record.remoteSurface=createTavernSpRemoteSurface({window:hostWindow,document:hostDocument,container:record.container,frame:record.frame,sessionId:record.sessionId,identity:()=>remoteSpIdentity(record),command:recoveryCommand,retrySave:()=>retryRemoteSpSave(record),externalRecovery:true,onClose:()=>closeRecordUi(record,true),onNativeDialogPending:pending=>{record.remoteNativeDialogPending=pending},report:error=>reportError('SP 原界面',error)});
                        record.remoteSurface.sync?.(prepared);
                        const recover=async()=>{
                            if(records.get(record.id)!==record||record.remoteDisposed||record.remoteUiReady||record.initializationFailed)return;
                            try{
                                const result=await recoveryCommand({kind:'ui',command:{operation:'recover'}});
                                if(record.remoteCacheRetry)return;
                                if(result?.notices?.some(item=>item.kind==='dialog'||item.kind==='file'))openRecordUi(record);
                                record.remoteSurface?.observeRecovery?.(result);
                            }catch(error){
                                if(records.get(record.id)!==record||record.remoteDisposed){if(error?.name!=='AbortError'&&error?.code!=='DSH_TAVERN_RUNTIME_REPLACED')reportError('SP 原界面恢复',error);return;}
                                if(record.remoteCacheRetry){reportError('SP 原界面恢复',error);return;}
                                record.remoteRecoveryError=String(error?.message||error);openRecordUi(record);record.remoteSurface?.sync?.({recoveryError:record.remoteRecoveryError});
                            }
                            finally{if(records.get(record.id)===record&&!record.remoteDisposed&&!record.remoteUiReady&&!record.remoteCacheRetry&&!record.initializationFailed)record.remoteRecoveryTimer=hostWindow.setTimeout(recover,400);}
                        };
                        void recover();
                        record.remoteComposer=installTavernSpRemoteComposer({window:hostWindow,input:migrationHost.composerInput(record.sessionId),composerEpoch:prepared.composerEpoch,getRoot:()=>migrationHost.composerRoot(record.sessionId),current:()=>remoteSpViewerCurrent(record),running:()=>migrationHost.composerRunning(record.sessionId),command:operation=>remoteSpRequest(record,'commandTavernSpOwner',{operation}).then(reply=>{if(reply?.completed!==true)throw Error('SP 输入桥回执未确认');return reply.result}),report:error=>reportError('SP 真实输入框',error)});
                        startRemoteSpSurfaceRequests(record);
                    }
                    // The owner reads its complete context from storage. Attach
                    // carries only the authenticated identity, never a Chat copy.
                    const dialogAnswers=record.remoteDialogAnswers||0;
                    let result=await remoteSpRequest(record,'attachTavernSpOwner');
                    if(!record.backgroundRemoteSp&&(result?.recoveryRequired===true||result?.dialogRecoveryRequired===true))
                        result=await recoverRemoteSp(record,result,dialogAnswers,()=>records.get(record.id)===record&&!record.remoteDisposed&&activeSessionId===record.sessionId&&!record.initializationCancelled&&!record.initializationFailed&&record.remoteIdentity?.capability===prepared.capability);
                    applyRemoteSpState(record,result);
                    if(!record.backgroundRemoteSp){
                        record.remoteSaveRecoveryRequired=false;
                        record.remoteUiReady=true;if(record.remoteRecoveryTimer)hostWindow.clearTimeout(record.remoteRecoveryTimer);
                        if(record.window&&!record.container.hidden||[...requestedUi].some(kind=>uiRequestMatchesRecord(kind,record)))openRecordUi(record);
                    }
                    record.remoteAttachmentPending=false;if(record.remoteRefreshRequested)refreshRemoteSp(record);maybeAnnounceReady();return result;
                })();
                void record.remoteAttached.catch(error=>{
                    if(records.get(record.id)!==record)return;
                    record.remoteAttachmentPending=false;
                    if(record.backgroundRemoteSp){record.initializationWorkPending=false;record.initializationWorkError=String(error?.message||error);}
                    record.initializationFailed=true;record.initializationWorkFailed=true;
                    for(const script of record.scripts.values())script.initializationFailed=true;
                    reportError('SP 持久执行者初始化',error);publishInitializationState();
                });
            }
            function createRecord(sessionId, scripts, context, trustedCardMode, recordId = "shared", uiKind = "", policy = {}) {
                const name = uiKind ? scripts[0].name : "共享脚本沙箱";
				const artifactOwner=token();
                const remoteOwner=options?.spOwned!==true&&options?.ownedSp!==true&&scripts.length===1&&scripts[0].id==='extension-sp-database'&&scripts[0].remoteSp===true;
                const backgroundRemoteSp=remoteOwner&&options?.background===true;
				const container = backgroundRemoteSp ? null : ensureRoot(recordId, uiKind ? name : "原版脚本界面");
				const frame = backgroundRemoteSp ? null : hostDocument.createElement("iframe");
				const fingerprint = scripts.map(function (script) { return script.id + "\n" + (script.sourceDigest || script.content)+"\nstartup="+JSON.stringify(script.mvuInitialization||null)+'\nremoteSp='+String(script.remoteSp===true); }).join("\n---\n") + "\ntrusted=" + String(trustedCardMode) + "\nchat=" + String(context.chatId || "") + "\nlifecycle=" + Number(context.lifecycleRevision || 0) + "\npolicy=" + JSON.stringify(policy) + "\nmvu=" + JSON.stringify(mvuDependency);
				const record = {
					id: recordId, container, uiKind, policy, mvuEpoch:++mvuDependencyEpoch,
					officialMvu: scripts.some(script => officialMvuSources.has(script)),
                    mvuCoreId: scripts.find(script => ["official-mvu", "card-mvu"].includes(script.system))?.id || "",
                    mvuVersionSelection: scripts.find(script => ["official-mvu", "card-mvu"].includes(script.system))?.mvuVersionSelection || null,
					sessionId: sessionId,
					name,
					trustedCardMode: trustedCardMode,
					startedAt: Date.now(),
                    scriptSources:scripts,
					fingerprint: fingerprint,
					token: artifactOwner,
					compatibilityId: token(),
					compatibilityCatalog: new Map((context.compatibilityCapabilities || []).map(function (entry) { return [entry.id, entry]; })),
					compatibilityPending: new Map(),
					compatibilityTail: Promise.resolve(),
					compatibilityTimer: null,
					hostArtifacts: frame && trustedCardMode && !uiKind ? createTavernHostArtifactScope({ document: hostDocument,ownerToken:artifactOwner }) : null,
					frame: frame,
					loaded: false,
					context: context,
					subscriptions: new Set(),
					subscriptionsReady: false,
					initializationFailed: false,
					initializationTimer: null,
					lastRuntimeError: "",
					scripts: new Map(scripts.map(function (script) { return [String(script.id), { id: String(script.id), sourceDigest:script.sourceDigest || script.content, system:script.system || '', mvuInitialization:script.mvuInitialization || null, name: String(script.name || script.id), loaded: false, subscriptionsReady: false, initializationFailed: false }]; }))
				};
                if(remoteOwner){
                    record.remoteOwner=true;record.backgroundRemoteSp=backgroundRemoteSp;record.initializationWorkPending=true;
                    if(frame){frame.title=name;frame.sandbox='allow-scripts';container.appendChild(frame);}
                    records.set(record.id,record);
                    attachRemoteSp(record);return record;
                }
				frame.title = uiKind ? name : "人物卡共享脚本沙箱";
				if (!trustedCardMode) frame.sandbox = "allow-scripts";
				frame.referrerPolicy = "no-referrer";
                const dependency = mvuDependencyStatus();
                const mvuReady = dependency?.state.phase === 'ready' && !scripts.some(script => String(script.id) === mvuDependency.id) ? { events: dependency.state.events } : null;
                const participants=scripts.map(script=>unloadAccess?.participants?.find(p=>p.scriptId===script.id&&p.sourceDigest===(script.sourceDigest||script.content)));
                const spUnload=participants.length&&participants.every(Boolean)&&unloadAccess.lifecycleRevision===Number(context.lifecycleRevision||0)?{unloadId:unloadAccess.unloadId,participants}:null;
                const projected = projectTavernScriptContext(context, scripts.map(script => String(script.id)), policy, false);
                if(projected.database&&projected.databaseInitialized===false&&!record.mvuCoreId&&scripts.length===1&&scripts[0].requiresInitialScriptDatabase)
                    record.initialDatabaseScope={chatId:projected.chatId,branchId:projected.branchId||'',lifecycleRevision:Number(projected.lifecycleRevision||0)};
                frame.srcdoc = buildTavernHelperScriptDocument({ ...(spUnload?{spUnload}:{}),token: record.token, scripts: scripts, officialMvu:Boolean(mvuDependency), mvuCoreId:mvuDependency?.id, mvuReady, background:options?.background===true, persistentOwner:options?.persistentOwner===true||options?.spOwned===true||options?.ownedSp===true, relayEvents:true, context: projected, trustedCardMode: trustedCardMode, networkAllowed:policy.capabilities?.includes('network'),assetAccess:policy.assetAccess });
                if (!options?.background && !options?.persistentOwner && !options?.spOwned && !options?.ownedSp) {
                    record.loadHistory = scriptHistoryEncoding(projected.messages)?.document?.compact;
                }
				frame.addEventListener("load", function () {
					if (records.get(record.id) !== record) return;
                    // Do not wait for a capability announcement or reuse it on a reload.
                    const loadHistory = record.compactHistory === 1 && record.loadHistory &&
                        Array.from(records.values()).some(peer => peer !== record && !peer.remoteOwner)
                        ? record.loadHistory : null;
                    record.loadHistory = null;
					record.loaded = true;
                    publishMvuDependencyState(record);
					for (const script of record.scripts.values()) script.loaded = true;
					post(record, { type: "dsh-tavern-helper-context", context: record.context, loadHistory });
					if (!record.subscriptionsReady && !record.initializationFailed && !record.mvuLoadState && !record.initializationTimer && !record.mvuDeferredStage && !record.mvuFirstStartWaiting) {
						record.initializationTimer = hostWindow.setTimeout(function () {
							settleInitialization(record, new Error("初始化超时（" + String(initializationTimeoutMs) + "ms）"));
						}, initializationTimeoutMs);
					}
					maybeAnnounceReady();
				});
                if (trustedCardMode) record.releaseInsertions = claimTavernHostInsertions(hostDocument, { token: record.token, group: gameArtifactOwner(record.hostArtifacts ? "" : record.token), frames: () => [record.frame], scriptIds: () => record.scripts.keys() });
				container.appendChild(frame);
				records.set(record.id, record);
                record.releaseDisplayedMessage = tavernDisplayedMessages.bind(frame.contentWindow,()=>({
                    trusted:record.trustedCardMode && options?.background!==true && !record.uiKind,
                    current:records.get(record.id)===record && record.sessionId===activeSessionId && (!record.displayCurrent || record.displayCurrent()),
                    sessionId:record.sessionId,lifecycleRevision:Number(record.context?.lifecycleRevision||0),renderTarget:record.displayTarget
                }));
				if (uiKind === 'extension-github') record.releaseMenu = legacyMenus?.registerScript?.(record.id, name, () => openRecordUi(record));
				return record;
			}
			function scriptsForView(view) {
				const scripts = Array.isArray(view && view.tavernHelperScripts) ? view.tavernHelperScripts.slice() : [];
				const mvu = view && view.tavernMvuRuntime;
				if (mvu && mvu.owner === "official" && mvu.assetUrl) {
					const core = {
						id: "__dsh_official_mvu__",
						name: "官方 MVU Core",
						system: "official-mvu",
						assetUrl: String(mvu.assetUrl),
                        mvuVersionSelection: mvu,
						content: 'await import(new URL(' + JSON.stringify(String(mvu.assetUrl)) + ', document.baseURI).href);',
						data: {}, buttons: [], info: ""
					};
					officialMvuSources.add(core);
					scripts.unshift(core);
				}
                if (mvu?.owner === "card") {
                    const index = scripts.findIndex(script => script.id === mvu.scriptId && script.system === "card-mvu");
                    if (mvu.status === "incompatible" || index < 0) scripts.unshift({id:mvu.scriptId || "__dsh_card_mvu_blocked__",name:"人物卡 MVU",system:"card-mvu",mvuVersionSelection:mvu,content:'throw new Error(' + JSON.stringify(mvu.message || '人物卡指定 MVU 未加载；保留原资源和剧情数据。') + ');',data:{},buttons:[],info:""});
                    else { const core = scripts.splice(index,1)[0]; scripts.unshift(Object.assign({},core,{mvuVersionSelection:mvu})); }
                }
				return scripts.map(script=>script.id==='extension-sp-database'&&view?.tavernSpOwned===true?{...script,remoteSp:true}:script);
			}
			function sync(sessionId, view) {
				const nextSessionId = String(sessionId || "");
				if (activeSessionId && activeSessionId !== nextSessionId) clear();
				activeSessionId = nextSessionId;
                // A view requested before a saved RPC can arrive after its receipt.
                // Keep the acknowledged state until an equally recent view arrives.
                const incoming=view?.tavernHelper;
                if(incoming&&[...records.values()].some(record=>record.context.chatId===incoming.chatId&&Number(record.context.lifecycleRevision||0)===Number(incoming.lifecycleRevision||0)&&Number(record.context.stateRevision)>Number(incoming.stateRevision)))return;
                spInputContext=incoming||null;
                if(options?.background!==true&&migrationHost){try{releaseSpNativeInput.ensure(migrationHost.composerInput(nextSessionId))}catch(error){if(spLogical())reportError('零层输入',error)}}
				const scripts = scriptsForView(view);
                expectedScriptIds = scripts.map(script => script.id);
                const dependencyCore = scripts.find(script => ["official-mvu", "card-mvu"].includes(script.system));
                mvuDependency = dependencyCore ? { id:dependencyCore.id, source:dependencyCore.sourceDigest || dependencyCore.content, assetUrl:dependencyCore.assetUrl || "", selection:dependencyCore.mvuVersionSelection || null } : null;
				const trustedCardMode = Boolean(view?.tavernRuntimePolicy?.trustedCardMode || Object.values(view?.tavernRuntimePolicy?.scriptPolicies || {}).some(policy=>policy.trustedCardMode));
				readinessKey = scripts.length === 0 ? "" : nextSessionId + "\n" + scripts.map(function (script) { return script.id + "\n" + (script.sourceDigest || script.content)+"\nstartup="+JSON.stringify(script.mvuInitialization||null)+'\nremoteSp='+String(script.remoteSp===true); }).join("\n---\n") + "\ntrusted=" + String(trustedCardMode);
				if (scripts.length === 0) { clear(); activeSessionId = nextSessionId; return; }
                const composerRoot=options?.background===true?null:migrationHost?.composerRoot?.(nextSessionId);
                if(composerRoot&&hostDocument.defaultView&&!releaseSlashComposer){
                    const ownerSessionId=nextSessionId;
                    releaseSlashComposer=installTavernRegisteredSlashComposer({window:hostWindow,document:hostDocument,getRoot:()=>migrationHost.composerRoot(ownerSessionId),getInput:()=>migrationHost.composerInput(ownerSessionId),report:error=>reportError('脚本命令',error),resolveCommand(name){
                        const matches=[...records.values()].flatMap(record=>[...(record.slashCommands||[])].filter(([,names])=>names.has(name)).map(([scriptId])=>({record,scriptId})));
                        if(!matches.length)return null;
                        return async line=>{
                            if(matches.length!==1)throw Error('多个脚本注册了 /'+name+'，请先关闭重复命令的脚本');
                            const {record,scriptId}=matches[0];
                            if(activeSessionId!==ownerSessionId||records.get(record.id)!==record)throw Error('脚本命令所属对话已关闭');
                            const result=await emitToRecord(record,'dsh_registered_slash_'+scriptId,[{line}],null,null,null,null,[scriptId]);
                            if(!result[0]?.handled)throw Error('脚本命令尚未准备好，请稍后重试');return result[0].pipe;
                        };
                    }});
                }
                if (!trustedCardMode && releaseHostComposer) { releaseHostComposer(); releaseHostComposer = null; }
                if (trustedCardMode && migrationHost && composerRoot && hostDocument.defaultView && !releaseHostComposer) {
                    const ownerSessionId = nextSessionId, input = migrationHost.composerInput(ownerSessionId);
                    releaseHostComposer = installFrameHostComposer(hostDocument,
                        node => Array.from(records.values()).some(record => record.frame === node),
                        text => {
                            if (activeSessionId !== ownerSessionId) throw new Error('脚本输入入口已失效');
                            const before = String(input.state.getSnapshot().draft || '');
                            performTavernComposerOperation(input, {kind:'write',text,expectedDraft:before});
                            return performTavernComposerOperation(input, {kind:'send',expectedDraft:text}, {running:migrationHost.composerRunning(ownerSessionId)});
                        }, error => reportError('脚本输入框', error), input, migrationHost.composerRoot ? () => migrationHost.composerRoot(ownerSessionId) : null);
                }
				const context = helperContext(view, scripts);
				const nextSnapshot = snapshot(context);
				const officialOwner = Boolean(view && view.tavernMvuRuntime && ["official", "card"].includes(view.tavernMvuRuntime.owner));
				const queuedEvents = officialOwner || context.serverEvents ? [] : eventsBetween(previous, nextSnapshot);
                for(const request of hostWindow.__dshTavernPendingScriptUi||[])if(request.sessionId===nextSessionId)requestedUi.add(request.kind||'companion');
                const groups = new Map();
                for (const script of scripts) {
                    const kind = script.uiKind || (script.originalUi ? 'companion' : '');
                    const id = kind ? 'ui:' + script.id : script===scripts[0] ? 'shared' : 'isolated:' + script.id;
                    if(!groups.has(id)) groups.set(id, { scripts: [], kind }); groups.get(id).scripts.push(script);
                }
                for(const id of records.keys()) if(!groups.has(id)) removeRecord(id);
                for(const [id, group] of groups) {
                    const policy = view?.tavernRuntimePolicy?.scriptPolicies?.[group.scripts[0].id] || view?.tavernRuntimePolicy || {};
                    const groupTrusted = policy.trustedCardMode === true && !['worldbook-plus','preset-comparison','preset-regex-binding','database-visualizer'].includes(group.kind);
                    const fingerprint = group.scripts.map(script => script.id + '\n' + (script.sourceDigest || script.content)+'\nstartup='+JSON.stringify(script.mvuInitialization||null)+'\nremoteSp='+String(script.remoteSp===true)).join('\n---\n') + '\ntrusted=' + String(groupTrusted) + '\nchat=' + String(context.chatId || '') + '\nlifecycle=' + Number(context.lifecycleRevision || 0) + '\npolicy=' + JSON.stringify(policy) + '\nmvu=' + JSON.stringify(mvuDependency);
                    let record = records.get(id);
                    if(record && record.fingerprint !== fingerprint) { removeRecord(id); record = null; }

                    if(!record) record = createRecord(nextSessionId, group.scripts, context, groupTrusted, id, group.kind, policy);
                    else { if(record.context!==context){record.context = context; post(record, {type:'dsh-tavern-helper-context', context});}
                        for(const event of queuedEvents) if(record.subscriptionsReady && record.subscriptions.has(String(event.name))) post(record,{type:'dsh-tavern-helper-event', name:event.name, args:event.args}); }
                    syncMvuDataReadiness(record);
                }
                previous = nextSnapshot; publishMvuDependencyState(); maybeAnnounceReady();
			}
            async function reloadWhenIdle(record){
                if(!record.reloadRequested||record.reloadLoading||[...pendingEvents.values()].some(event=>event.record===record))return;
                record.reloadLoading=true;
                try{
                    const fresh=await invoke("getSession",{},record.sessionId);
                    if(records.get(record.id)!==record)return;
                    if(!fresh?.view?.tavernHelper)throw new Error("未能读取脚本已保存的状态，请重试打开");
                    const {sessionId,scriptSources,trustedCardMode,id,uiKind,policy}=record;
                    const context=helperContext(fresh.view,scriptSources);
                    removeRecord(id);createRecord(sessionId,scriptSources,context,trustedCardMode,id,uiKind,policy);
                }catch(error){record.reloadLoading=false;reportError("脚本重新打开",error);}
            }
			function receive(event) {
				const data = event && event.data;
				if (!data || !data.token) return;
				const record = Array.from(records.values()).find(function (item) { return item.frame && item.token === data.token && event.source === item.frame.contentWindow; });
				if (!record) return;
                if(data.type==='dsh-tavern-helper-context-resync'){post(record,{type:'dsh-tavern-helper-context',context:record.context,forceSnapshot:true});return;}
                const databaseMessage=data.type==='dsh-tavern-original-database-ready'&&(options?.ownedSp===true||options?.spOwned===true)?{...data,ready:data.ready===true}:data;
                if(databaseProviders.receive(record,databaseMessage)) {
                    if (data.type === "dsh-tavern-original-database-ready" && data.ready === true && record.scripts.has("extension-sp-database") && (record.initializationWorkWaiting || record.initializationWorkTimedOut)) {
                        if (record.initializationWorkTimer) hostWindow.clearTimeout(record.initializationWorkTimer);
                        record.initializationWorkTimer = null;
                        record.initializationWorkWaiting = false;
                        record.initializationWorkTimedOut = false;
                        publishInitializationState();
                    }
                    if(data.type==='dsh-tavern-original-database-ready'&&(options?.ownedSp===true||options?.spOwned===true)){
                        record.cacheRetrySignal=data.ready===false&&data.cacheRetryAvailable===true;
                        publishInitializationState();
                    }
                    return;
                }
                if(data.type==='dsh-tavern-helper-slash-commands'){
                    if(!record.scripts.has(data.scriptId)||!Array.isArray(data.names))return;
                    (record.slashCommands||=new Map()).set(data.scriptId,new Set(data.names.filter(name=>typeof name==='string'&&name.length>0&&!/[\s/|]/.test(name)).map(name=>name.toLowerCase())));return;
                }
                if(data.type==='dsh-tavern-helper-initialization-progress'){
                    if (!record.loaded && record.loadHistory && data.stage === "dependencies" && data.compactHistory === 1) record.compactHistory = 1;
                    initializationProgress(record,data.stage);return;
                }
                if(data.type==='dsh-tavern-helper-reload-request'){record.reloadRequested=true;reloadWhenIdle(record);return;}
                if(data.type==='dsh-tavern-helper-download'){if(typeof data.text!=='string'||data.text.length>8_000_000)return;const url=hostWindow.URL.createObjectURL(new hostWindow.Blob([data.text],{type:'application/json;charset=utf-8'})),link=hostDocument.createElement('a');link.href=url;link.download=String(data.filename||'预设.json').replace(/[\\/:*?"<>|]/g,'_');hostDocument.body.appendChild(link);link.click();hostWindow.setTimeout(()=>{link.remove();hostWindow.URL.revokeObjectURL(url)},1000);return;}
                if(data.type==='dsh-tavern-helper-open-chat'){if(data.targetSessionId)hostWindow.dispatchEvent(new CustomEvent('dsh-tavern-helper-navigate',{detail:{sessionId:data.targetSessionId,mode:data.mode||'story'}}));return;}
                if(data.type === "dsh-tavern-helper-open-presets"){tavernFloatingWindows.open(record.sessionId,"play-presets","预设管理","presets");return;}
                if (data.type === "dsh-tavern-helper-open-database") { tavernFloatingWindows.open(record.sessionId, "database", "SP·数据库", "tables"); return; }
                if (data.type === 'dsh-tavern-mvu-dependency-request') { publishMvuDependencyState(record); return; }
                if (data.type === 'dsh-tavern-mvu-global-initialized') {
                    if (!record.mvuCoreId || data.scriptId !== record.mvuCoreId) return;
                    record.mvuGlobalInitialized = true;
                    record.mvuGlobalEvents = Object.fromEntries(Object.entries(data.events || {}).filter(([key,value]) => key.length < 100 && typeof value === 'string' && value.length < 200));
                    publishMvuDependencyState(); return;
                }
                if (data.type === "dsh-tavern-mvu-load-diagnostic") { recordMvuLoadDiagnostic(record, data.diagnostic); return; }
				if (data.type === "dsh-tavern-mvu-load-state") {
					const core = record.scripts.get(record.mvuCoreId);
					if (!core || core.subscriptionsReady || (core.initializationFailed && !record.mvuLoadState?.canRetry)) return;
					const state = data.state;
					if (!state || !["loading", "failed", "evaluating"].includes(state.phase)) return;
					// Bootstrap can report before the iframe load event (top-level await).
					record.loaded = true;
					if (record.mvuLoadState && record.mvuLoadState.phase === "evaluating") return;
					if (record.initializationTimer) hostWindow.clearTimeout(record.initializationTimer);
					record.initializationTimer = null;
					record.mvuLoadState = { phase: state.phase, canRetry: state.phase === "failed", attempt: Number(state.attempt) || 0, error: String(state.error || "").slice(0, 4000) };
					if (state.phase === "failed") {
                        core.initializationFailed = true; core.initializationError = record.mvuLoadState.error;
                        record.initializationFailed = true;
                        publishMvuDependencyState(); publishInitializationState();
                    }
                    if (state.phase === "failed") invoke("recordMvuRuntimeDiagnostic", { diagnostic: { level: "error", scriptId: core.id, message: "MVU 下载重试耗尽，等待手动重新加载：" + record.mvuLoadState.error } }, record.sessionId).catch(function () {});
					if (state.phase === "evaluating") { record.initializationStage="mvu-module"; record.initializationTimer = hostWindow.setTimeout(function () { settleInitialization(record, new Error("MVU 核心模块初始化超时")); }, options?.initializationTimeoutMs ? initializationTimeoutMs : 30000); }
					onMvuLoadState(record.mvuLoadState);
					return;
				}
				if (data.type === "dsh-tavern-helper-compatibility") {
					const script = record.scripts.get(data.scriptId);
					const entry = record.compatibilityCatalog.get(data.capabilityId);
					if (!script || !entry || !Number.isSafeInteger(data.count) || data.count < 1) return;
					const key = script.id + "\n" + entry.id;
					const previous = record.compatibilityPending.get(key);
					if (!previous && record.compatibilityPending.size >= 512) { void flushCompatibility(record); }
					if (!previous || previous.count < data.count) record.compatibilityPending.set(key, {
						scriptId: script.id, scriptName: script.name, capabilityId: entry.id, count: data.count,
						argumentTypes: (Array.isArray(data.argumentTypes) ? data.argumentTypes : []).slice(0, 12).map(type => ["undefined", "null", "boolean", "number", "bigint", "string", "symbol", "function", "object"].includes(type) ? type : "unknown")
					});
					if (!record.compatibilityTimer) record.compatibilityTimer = hostWindow.setTimeout(function () { void flushCompatibility(record); }, 250);
					return;
				}
				if (data.type === "dsh-tavern-helper-diagnostic") {
					const diagnostic = { kind: "console", level: data.level === "error" ? "error" : "warn", scriptId: String(data.scriptId || ""), message: String(data.message || "").slice(0, 4000) };
					const pending = pendingEvents.get(record.id + "\n" + String(data.eventId || ""));
					if (pending && pending.diagnostics) { if (pending.diagnostics.length < 50) pending.diagnostics.push(diagnostic); }
					else if (!data.eventId) invoke("recordMvuRuntimeDiagnostic", { diagnostic: diagnostic }, activeSessionId).catch(function () {});
					return;
				}
				if (data.type === "dsh-tavern-script-storage-state" || data.type === 'dsh-tavern-facade-save-state') {
                    const prefix=data.type==='dsh-tavern-facade-save-state'?'facade':'storage';
                    record[prefix+'Pending'] = Math.max(0,Number(data.pending)||0); record[prefix+'Failed'] = Math.max(0,Number(data.failed)||0);
                    const label = record.container?.querySelector?.('[data-script-save-status]');
                    if (label) label.textContent = record.storageFailed||record.facadeFailed ? '插件数据保存失败' : record.storagePending||record.facadePending ? '插件数据保存中…' : '插件数据已保存';
                    return;
                }
                if (data.type === "dsh-tavern-helper-ui-open") { openRecordUi(record); return; }
				if (data.type === "dsh-tavern-helper-ui-close") { closeRecordUi(record); return; }
				if (data.type === "dsh-tavern-helper-subscriptions") {
					record.subscriptions = new Set((Array.isArray(data.names) ? data.names : []).map(String));
					const statuses = Array.isArray(data.scripts) ? data.scripts : [];
					// A failed core also counts as finished in the frame's ready
					// flag. Settle this report once, after applying all script states.
					let shouldSettle = data.ready === true;
					for (const status of statuses) {
						const script = record.scripts.get(String(status && status.id || ""));
						if (!script) continue;
						const wasReady = script.subscriptionsReady;
						script.subscriptionsReady = status.ready === true;
                        script.subscriptions=new Set((Array.isArray(status.names)?status.names:[]).map(String));
						script.initializationFailed = !mvuDependency || script.id===record.mvuCoreId ? status.failed===true : script.initializationFailed || status.failed===true;
						if (script.subscriptionsReady && !script.initializationFailed) resolveError("人物卡脚本「" + script.name + "」", record.initializationErrorAt || record.startedAt);
						if (script.id === record.mvuCoreId && (script.subscriptionsReady || script.initializationFailed)) {
                            // Core readiness ends the core timer; companion source/evaluation has its own deadline.
                            if (script.subscriptionsReady && !script.initializationFailed && !wasReady) initializationProgress(record, "source");
							const phase = script.initializationFailed ? "initialization-failed" : "subscriptions-ready";
							if (record.mvuLastInitializationDiagnostic !== phase) recordMvuLoadDiagnostic(record, { phase: phase, message: mvuInitializationError(record) });
							record.mvuLastInitializationDiagnostic = phase;
							if (script.initializationFailed) {
								record.mvuLoadState = { phase: "error", canRetry: false, error: mvuInitializationError(record) };
								onMvuLoadState(record.mvuLoadState);
								shouldSettle = true;
							}
						}
					}
                    databaseProviders.invalidate();
                    // mvuPending is diagnostic timing, not proof that no effects
                    // occurred. Preserve failed realms even if this notice crossed
                    // the core-ready broadcast; do not clear errors or local edits.
					if (statuses.length === 0 && record.scripts.size === 1 && data.ready === true) {const script=record.scripts.values().next().value;script.subscriptionsReady = true;script.subscriptions=record.subscriptions;}
					if (data.ready === true) {
						record.initializationFailed = Boolean(record.scripts.get(record.mvuCoreId)?.initializationFailed);
						record.subscriptionsReady = !record.initializationFailed;
						if (!record.initializationFailed) resolveError("人物卡共享脚本沙箱", record.initializationErrorAt || record.startedAt);
					}
					if (shouldSettle) settleInitialization(record);
					syncMvuDataReadiness(record);
					if (!shouldSettle) publishMvuDependencyState();
					if (record.mvuCoreId && record.scripts.get(record.mvuCoreId)?.subscriptionsReady) publishMutation(activeSessionId);
					return;
				}
				if (data.type === "dsh-tavern-helper-event-progress") {
					const pending = pendingEvents.get(record.id + "\n" + String(data.eventId || ""));
					if (pending?.coreStartup && data.phase === "completed" && data.scriptId === record.mvuCoreId) pending.coreListenerCompleted = true;
                    if (pending) pending.activeScriptId = data.phase === "completed" ? "" : String(data.scriptId || "");
					return;
				}
				if (data.type === "dsh-tavern-helper-event-complete") {
					const eventId = record.id + "\n" + String(data.eventId || "");
					const pending = pendingEvents.get(eventId);
					if (!pending || pending.record !== record || pending.finishing) return;
					// Close admission now, but keep accepted RPCs and the deadline alive
					// until persistence finishes. A callback reply is not a write receipt.
					pending.finishing = true;
					const finish = function () {
						if (pendingEvents.get(eventId) !== pending) return;
						pendingEvents.delete(eventId);
						closeEventId(eventId);
						hostWindow.clearTimeout(pending.timer);
						if (data.error) {
							const script = record.scripts.get(String(data.scriptId || pending.activeScriptId || ""));
							const prefix = script ? "人物卡脚本「" + script.name + "」" : "共享脚本沙箱";
							const error = new Error(prefix + "处理事件「" + pending.name + "」失败：" + String(data.error));
                            const initializationWaiting = record.initializationWorkPending && pending.name === "CHAT_CHANGED" && record.scripts.has("extension-sp-database") && data.errorCode === "DSH_TAVERN_SP_INITIALIZING" && data.error === "SP 原包聊天数据初始化未完成，当前仅可查看缓存。";
                            if (initializationWaiting) error.code = "DSH_TAVERN_SP_INITIALIZING";
                            else {
                                if (record.initializationWorkPending && pending.name === "CHAT_CHANGED" && script) script.initializationFailed = true;
                                reportError(script ? "人物卡脚本「" + script.name + "」" : "人物卡共享脚本沙箱", error);
                            }
							pending.reject(error);
						} else if (pending.writeError) pending.reject(pending.writeError);
						else {
                            if (pending.coreStartup && pending.coreListenerCompleted) {
                                record.mvuStartupAcknowledged = true;
                                syncMvuDataReadiness(record);
                            }
                            pending.resolve(clone(Array.isArray(data.args) ? data.args : []));
                        }
                        if (record.reloadRequested) hostWindow.setTimeout(() => reloadWhenIdle(record), 0);
					};
					if (data.error || !pending.writes || pending.writes.size === 0) finish();
					else Promise.all(Array.from(pending.writes)).then(finish);
					return;
				}
				if (data.type === "dsh-tavern-helper-bootstrap-failed") {
					const message = String(data.message || "人物卡脚本依赖加载失败");
					if (!record.subscriptionsReady && !record.initializationFailed) settleInitialization(record, new Error(message), "initialization-failed");
					return;
				}
				if (data.type === "dsh-tavern-helper-script-runtime") {
					const message = String(data.message || "人物卡脚本运行失败");
					const script = record.scripts.get(String(data.scriptId || ""));
					const source = script ? "人物卡脚本「" + script.name + "」" : "人物卡" + record.name;
					if (script && !script.subscriptionsReady) script.initializationError = message.slice(0, 4000);
					invoke("recordMvuRuntimeDiagnostic", { diagnostic: { level: "error", scriptId: String(data.scriptId || ""), message: message.slice(0, 4000), moduleFailure: data.moduleFailure } }, activeSessionId).catch(function () {});
					const errorKey = String(data.scriptId || "") + "\n" + message;
					if (!record.runtimeErrorKeys) record.runtimeErrorKeys = new Set();
					if (!record.runtimeErrorKeys.has(errorKey)) {
						if (record.runtimeErrorKeys.size >= 200) record.runtimeErrorKeys.delete(record.runtimeErrorKeys.values().next().value);
						record.runtimeErrorKeys.add(errorKey);
						const error = new Error(message);
						if (data.moduleFailure && data.moduleFailure.phase === "module-load") error.dshTavernModuleFailure = sanitizeTavernModuleFailure(data.moduleFailure);
						reportError(source, error);
					}
					return;
				}
				if(data.type === "dsh-tavern-helper-call" && data.method === "getTavernSqlCode") {
                    loadTavernSqlCode(hostWindow).then(sqlCode=>{if(records.get(record.id)===record)post(record,{type:"dsh-tavern-helper-response",requestId:data.requestId,ok:true,result:{sqlCode}});},error=>post(record,{type:"dsh-tavern-helper-response",requestId:data.requestId,ok:false,error:String(error.message||error)}));
                    return;
                }
				if (data.type !== "dsh-tavern-helper-call" || (data.method !== 'emitTavernHelperEvent' && !allowedMethods.has(data.method))) return;
                if(record.initializationCancelled){post(record,{type:'dsh-tavern-helper-response',requestId:data.requestId,ok:false,error:'脚本操作已取消，已拒绝迟到调用'});return;}
				if (!data.scriptId && record.scripts.size === 1) data.scriptId = record.scripts.keys().next().value;
				if (!record.scripts.has(String(data.scriptId || '')) || data.lifecycleRevision !== undefined && Number(data.lifecycleRevision) !== Number(record.context.lifecycleRevision || 0)) {
					post(record,{type:'dsh-tavern-helper-response',requestId:data.requestId,ok:false,error:'脚本身份不属于此窗口或生命周期已变化'});return;
				}
                if (data.eventId && (closedEventIds.has(record.id + "\n" + String(data.eventId)) || pendingEvents.get(record.id + "\n" + String(data.eventId))?.finishing)) {
					post(record, { type: "dsh-tavern-helper-response", requestId: data.requestId, ok: false, error: "事件已经结束，已拒绝迟到写入" });
					return;
				}
				// R8 Z61: a background runtime has no page for these. Refuse them here and
				// mark the refusal so the frame does not count it against the event: an
				// optional script that starts one without awaiting it (Choice's automatic
				// options) must not fail MESSAGE_RECEIVED, stop the event journal and block
				// the next turn. A script that awaits the call still gets the error; the skip
				// is kept as a warning on the event. Calls that may write stay ordinary.
                if (options?.background === true && foregroundOnlyMethods.has(data.method) && !(options?.persistentOwner===true&&['tavernSpZeroLayerView','tavernHelperComposer'].includes(data.method))) {
					const script = record.scripts.get(String(data.scriptId || ''));
					const message = '「' + data.method + '」只能在打开的游戏页面里使用；页面关闭时由后台运行脚本，此调用已跳过。';
					const diagnostic = { kind: 'console', level: 'warn', scriptId: String(data.scriptId || ''), message: '后台跳过：脚本「' + String(script?.name || data.scriptId || '') + '」' + message };
					const pending = pendingEvents.get(record.id + '\n' + String(data.eventId || ''));
					if (pending && pending.diagnostics && pending.diagnostics.length < 50) pending.diagnostics.push(diagnostic);
					// Journal events do not keep their diagnostics: log the skip to the session's
					// script-runtime diagnostics, once per script and method for this runtime.
					const reportKey = String(data.scriptId || '') + '\n' + data.method;
					if (!record.foregroundOnlyReported) record.foregroundOnlyReported = new Set();
					if (!record.foregroundOnlyReported.has(reportKey)) { record.foregroundOnlyReported.add(reportKey); invoke('recordMvuRuntimeDiagnostic', { diagnostic: diagnostic }, record.sessionId || activeSessionId).catch(function () {}); }
					post(record, { type: 'dsh-tavern-helper-response', requestId: data.requestId, ok: false, foregroundOnly: true, error: message });
					return;
				}
				const parentEvent = pendingEvents.get(record.id + '\n' + String(data.eventId || ''));
                if (String(data.eventId || '').startsWith('display-render:') && !parentEvent) {
                    post(record,{type:'dsh-tavern-helper-response',requestId:data.requestId,ok:false,error:'正文显示事件已结束，已拒绝迟到写入'}); return;
                }
                if (parentEvent?.displayTarget && (!parentEvent.displayTarget.current() || !parentEvent.displayCurrent())) {
                    post(record,{type:'dsh-tavern-helper-response',requestId:data.requestId,ok:false,error:'正文显示目标已失效，写入未执行'}); return;
                }
				if (data.method === 'emitTavernHelperEvent') {
					// Browser-local event relay is deliberately outside rpcTail: nested
					// listeners can await each other's normal RPCs without queue deadlock.
					const relayTask = (async () => {
						if (data.eventId && !parentEvent) throw Error('事件已经结束，无法转发');
						const name = String(data.args?.name || '');
						if (!name || !Array.isArray(data.args?.args)) throw Error('脚本事件参数无效');
						const ancestors = [...(parentEvent?.ancestors || []), ...(data.eventId ? [{record, eventId: String(data.eventId)}] : [])];
						if (ancestors.length > 32) throw Error('脚本事件递归超过 32 层');
						const relay = {rootEventId: parentEvent?.rootEventId || '', ancestors,displayTarget:parentEvent?.displayTarget,displayCurrent:parentEvent?.displayCurrent};
						let args = clone(data.args.args);
						for (const target of records.values()) {
							if (target === record || (!target.subscriptions.has(name)&&!(target.remoteOwner&&(!target.loaded||!target.subscriptionsReady)&&(!target.initializationFailed||target.backgroundRemoteSp)))) continue;
							const access = tavernEventRelayAccess(record, target);
							if (!access.deliver) continue;
							if (records.get(record.id) !== record || (data.eventId && pendingEvents.get(record.id + '\n' + data.eventId) !== parentEvent)) throw Error('脚本事件已失效');
							let returned;
                            const previousTarget=target.displayTarget,previousCurrent=target.displayCurrent;
                            if(parentEvent?.displayTarget){target.displayTarget=parentEvent.displayTarget;target.displayCurrent=parentEvent.displayCurrent;}
                            try{returned = await emitToRecord(target, name, args, null, parentEvent?.diagnostics, 'helper-relay-' + (++eventSequence), null, null, relay);}
                            finally{target.displayTarget=previousTarget;target.displayCurrent=previousCurrent;}
							if (access.mutable) args = returned;
						}
						return {args};
					})();
					relayTask.then(result => post(record, {type:'dsh-tavern-helper-response', requestId:data.requestId, ok:true, result}), error => post(record, {type:'dsh-tavern-helper-response', requestId:data.requestId, ok:false, error:String(error.message || error)}));
					return;
				}
				const transactionEventId = parentEvent ? parentEvent.rootEventId : String(data.eventId || '');
					let mutationArgs = Object.assign({}, data.args || {}, { ...(data.spRecoveryToken?{spRecoveryToken:String(data.spRecoveryToken)}:{}), scriptScope:'frame', sessionId:record.sessionId, scriptId: String(data.scriptId || ""), expectedLifecycleRevision: Number(record.context?.lifecycleRevision || 0), apiCallOrigin: { scriptId: String(data.scriptId || ""), scriptName: String(record.scripts.get(String(data.scriptId || ""))?.name || ""), eventId: String(data.eventId || ""), requestId: String(data.requestId || "") } });
					mutationArgs.apiCallOrigin.eventId = transactionEventId;
                    if (["patchTavernHelperWorldbook", "replaceTavernHelperWorldbook", "saveTavernWorldInfo", "saveTavernChatData"].includes(data.method)) mutationArgs.eventId = transactionEventId;
					if (data.method === "updateTavernHelperPrompts" || data.method === "updateTavernHelperVariables" || data.method === "updateTavernHelperMessages" || data.method === "createTavernHelperMessages" || data.method === "mutateTavernHelperHistory") {
						mutationArgs = Object.assign({}, mutationArgs, {
							eventId: transactionEventId,
							expectedLifecycleRevision: Math.max(0, Number(data.lifecycleRevision !== undefined ? data.lifecycleRevision : record.context && record.context.lifecycleRevision) || 0)
						});
				}
				const officialCore = data.method === "createTavernHelperMessages"
					? Array.from(records.values()).find(peer => peer.scripts.get("__dsh_official_mvu__")?.system === "official-mvu") : null;
				if (data.method === "createTavernHelperMessages") mutationArgs.localOfficialCore = Boolean(officialCore);
				const promptOperation = data.method === "updateTavernHelperPrompts" && mutationArgs.operation;
				const batchKey = JSON.stringify([data.scriptId, data.eventId, mutationArgs.expectedLifecycleRevision]);
				const queued = record.queuedPromptBatch;
				let rpcTask;
				if (promptOperation && queued && queued.key === batchKey && queued.operations.length < 64) {
					queued.operations.push(promptOperation);
					// Every caller receives persistence confirmation, but refresh the host once.
					rpcTask = queued.task.then(function (result) { return Object.assign({}, result, { updated: false }); });
				} else {
					record.queuedPromptBatch = null;
					const batch = promptOperation ? { key: batchKey, operations: [promptOperation] } : null;
					if (batch) mutationArgs.operation = { kind: "batch", operations: batch.operations };
					rpcTask = (record.rpcTail || Promise.resolve()).catch(function () {}).then(function () {
						if (record.queuedPromptBatch === batch) record.queuedPromptBatch = null;
                        function assertCurrent() {
                            if (records.get(record.id) !== record) throw new Error("脚本运行时已失效");
                            if (parentEvent?.displayTarget && (!parentEvent.displayTarget.current() || !parentEvent.displayCurrent())) throw new Error('正文显示目标已失效，写入未执行');
                            if (data.eventId && closedEventIds.has(record.id + "\n" + String(data.eventId))) throw new Error("事件已经结束，已拒绝迟到写入");
                        }
                        assertCurrent();
                        if (data.method === "updateTavernHelperPrompts" || data.method === "updateTavernHelperVariables") {
                            delete mutationArgs.receiptPrefixV1;
                            const history = helperContextMemo?.history;
                            if (history && history.rows.length > 1 && history.json.length >= 256 * 1024 &&
                                options?.background !== true && record.sessionId === activeSessionId &&
                                !String(transactionEventId).startsWith("mvu:") && (promptOperation || ["chat", "message"].includes(mutationArgs.option?.type)) &&
                                hostWindow.crypto?.subtle && hostWindow.TextEncoder && !("toJSON" in Object.prototype || "toJSON" in Array.prototype)) {
                                return invokeWithReceiptHistory(data.method, mutationArgs, record.sessionId, history, assertCurrent);
                            }
                        }
						if(['tavernHelperDatabaseTemplates','commitTavernScriptDatabase','fillTavernScriptDatabase'].includes(data.method)){
                            const operation=data.method==='tavernHelperDatabaseTemplates'?mutationArgs.operation:{kind:data.method==='fillTavernScriptDatabase'?'fill':'mutate',command:mutationArgs.command,expectedRevision:mutationArgs.expectedRevision};
                            const routed=databaseProviders.request(record,{...mutationArgs,operation},{isCurrent:()=>!data.eventId||!closedEventIds.has(record.id+'\n'+String(data.eventId))&&(!parentEvent||pendingEvents.get(record.id+'\n'+String(data.eventId))===parentEvent)&&(!parentEvent?.displayTarget||parentEvent.displayTarget.current()&&parentEvent.displayCurrent())});if(routed)return routed;
                        }
                        if(spOwnedTaskMethods.has(data.method)&&!(options?.persistentOwner===true&&mutationArgs.scriptId==='extension-sp-database'&&record.scripts.size===1&&record.scripts.has('extension-sp-database')))throw Error('SP 持久任务仅允许专用原包执行者调用');
                        if(data.method==='getTavernScriptResource'){
                            delete mutationArgs.initialScriptDatabase;
                            const ownSource=record.scriptSources.some(script=>script.id===mutationArgs.scriptId&&script.sourceDigest===mutationArgs.digest);
                            const provider=ownSource&&record.initialDatabaseScope&&spProvider();
                            const project=result=>Object.assign({},result,{content:scopeTavernAssetText(rewriteTavernStaticMarkup(result.content),record.policy.assetAccess)});
                            if(provider?.remoteOwner&&provider!==record&&!data.eventId)
                                return readInitialDatabaseSource(record,provider,mutationArgs,assertCurrent).then(project);
                            const key=record.sessionId+'\n'+mutationArgs.scriptId+'\n'+String(mutationArgs.digest||'')+'\n'+String(record.policy.assetAccess?.prefix || '');
                            if(!sourceRequests.has(key)){const task=invoke(data.method,mutationArgs,record.sessionId);sourceRequests.set(key,task);task.catch(()=>{if(sourceRequests.get(key)===task)sourceRequests.delete(key);});if(sourceRequests.size>24)sourceRequests.delete(sourceRequests.keys().next().value);}
                            return sourceRequests.get(key).then(result=>record.scriptSources.some(script=>script.sourceDigest===mutationArgs.digest)?project(result):result);
                        }
                        if(data.method==='tavernSpZeroLayerView'){
                            if(mutationArgs.scriptId!=='extension-sp-database'||!record.scripts.has('extension-sp-database')||record.sessionId!==activeSessionId||mutationArgs.expectedLifecycleRevision!==Number(record.context.lifecycleRevision||0))throw Error('零层显示调用已失效');
                            if(options?.persistentOwner===true)return invoke(data.method,mutationArgs,record.sessionId);
                            const operation=mutationArgs.operation,scope={sessionId:record.sessionId,chatId:record.context.chatId,lifecycleRevision:Number(record.context.lifecycleRevision||0)};
                            const result=tavernSpLiveSurfaces.command(scope,operation,(method,query)=>databaseProviders.requestPanel(record.sessionId,{kind:'zero-read',method,query}),ready=>post(record,{type:'dsh-tavern-sp-game-state',ready}));
                            record.spZeroLayerViewActive=operation.kind!=='dispose';return result;
                        }
                        if(data.method==='tavernHelperBrowserCache' && record.uiKind==='preset' && !mutationArgs.operation){
                            if(record.uiKind!=='preset'||!record.scripts.has(mutationArgs.scriptId)||mutationArgs.expectedLifecycleRevision!==Number(record.context.lifecycleRevision||0))throw new Error('脚本缓存调用已失效');
                            return invoke(data.method,mutationArgs,record.sessionId).then(async values=>{const operations=[];for(const key of Object.keys(hostWindow.localStorage))if(key.startsWith('izumi_floating_window_')&&!Object.hasOwn(values,key))operations.push({kind:'set',key,value:hostWindow.localStorage.getItem(key)});if(operations.length){await invoke(data.method,{...mutationArgs,operation:{kind:'batch',operations}},record.sessionId);for(const op of operations)values[op.key]=op.value;}return values;});
                        }
                        if(data.method==='triggerTavernSlash'){
                            assertTavernFrameSlash(mutationArgs.line,record.trustedCardMode);
                            if(!record.scripts.has(mutationArgs.scriptId)||mutationArgs.expectedLifecycleRevision!==Number(record.context.lifecycleRevision||0)||record.sessionId!==activeSessionId)throw Error('脚本调用已失效');
                            if(options?.persistentOwner===true&&mutationArgs.scriptId==='extension-sp-database'&&record.scripts.size===1)return invoke(data.method,mutationArgs,record.sessionId);
                            if(!migrationHost)throw Error('当前没有可交互的对话窗口');
                            return migrationHost.executeSlash(String(mutationArgs.line||''),record.sessionId);
                        }
                        if(data.method==='tavernHelperComposer'){
                            if(!record.scripts.has(mutationArgs.scriptId)||mutationArgs.expectedLifecycleRevision!==Number(record.context.lifecycleRevision||0)||record.sessionId!==activeSessionId)throw new Error('脚本输入调用已失效');
                            if(options?.persistentOwner===true&&mutationArgs.scriptId==='extension-sp-database'&&record.scripts.size===1)return invoke(data.method,mutationArgs,record.sessionId);
                            if(!migrationHost)throw new Error('当前对话输入框不可用');
                            const input=migrationHost.composerInput(record.sessionId);
                            releaseSpNativeInput.ensure(input);
                            if(!record.composerStop){record.composerRevision=0;record.composerStop=input.state.subscribe(()=>{record.composerRevision++;post(record,{type:'dsh-tavern-composer-state',value:{draft:String(input.state.getSnapshot().draft||''),revision:record.composerRevision}})})}
                            return performTavernComposerOperation(input,mutationArgs.operation,{revision:()=>record.composerRevision,running:migrationHost.composerRunning(record.sessionId),stop:()=>migrationHost.stopComposer(record.sessionId)});
                        }
                        return invoke(data.method, mutationArgs, record.sessionId);
					});
					// Independent source/file reads can run concurrently after earlier mutations.
                    // Mutations retain their ordered acknowledgement chain.
                    const independentRead = data.method === "tavernSpWebRequest" || data.method === "triggerTavernSlash" || data.method === "getTavernScriptResource" || (data.method === "tavernScriptFiles" && ["read", "verify"].includes(mutationArgs.operation?.kind));
                    // Dispatch waits for earlier mutations but executes the original
                    // task, whose owner checks/checkpoints/saves reenter this RPC lane.
                    // Its completion cannot become the prerequisite for those calls.
                    const ownedTaskDispatch = data.method === 'dispatchTavernSpOwnedTask';
                    if (!independentRead && !ownedTaskDispatch) record.rpcTail = rpcTask;
					if (batch) { batch.task = rpcTask; record.queuedPromptBatch = batch; }
				}
				if (officialCore) rpcTask = rpcTask.then(async result => {
					if (!result?.officialMvuPlayerFloors?.length || result.stale) return result;
					let context = result.context;
					for (const id of result.officialMvuPlayerFloors) {
						if (record !== records.get(record.id) || officialCore !== records.get(officialCore.id) ||
							record.context.chatId !== context.chatId || record.context.lifecycleRevision !== context.lifecycleRevision)
							throw Error("玩家楼层已创建，聊天已切换");
						if (!officialCore.subscriptionsReady || !officialCore.subscriptions.has("MESSAGE_SENT"))
							throw Error("玩家楼层已创建，官方 MVU 尚未就绪");
						const ancestors = [...(parentEvent?.ancestors || []), ...(parentEvent ? [{record, eventId:data.eventId}] : [])];
						await emitToRecord(officialCore, "MESSAGE_SENT", [id], context, parentEvent?.diagnostics,
							"helper-floor-" + (++eventSequence), null, ["__dsh_official_mvu__"],
							{rootEventId: parentEvent?.rootEventId || "", ancestors});
						context = officialCore.context;
					}
					return {...result, context};
				});
				record.rpcInFlight = (record.rpcInFlight || 0) + 1;
				const writeOwner = pendingEvents.get(record.id + "\n" + String(data.eventId || ""));
				if (writeOwner && writeOwner.record === record) {
					if (!writeOwner.writes) writeOwner.writes = new Set();
					const receipt = rpcTask.then(function (result) {
						if (result && result.stale) throw new Error("聊天已变化，事件写入未保存");
					}).catch(function (error) { if (!writeOwner.writeError) writeOwner.writeError = error; });
					writeOwner.writes.add(receipt);
					receipt.then(function () { writeOwner.writes.delete(receipt); });
				}

				rpcTask.then(function (result) {
                    record.rpcInFlight = Math.max(0, record.rpcInFlight - 1);
                    if(data.method==='tavernFrontendCharacterCatalog'&&result?.nativeCatalog){
                        const {nativeCatalog,...frameResult}=result;
                        result=frameResult;
                        if(records.get(record.id)===record&&activeSessionId===record.sessionId)
                            hostWindow.dispatchEvent(new hostWindow.CustomEvent('dsh-tavern-warmed-cards',{detail:nativeCatalog}));
                    }
					if (records.get(record.id) === record && result && !result.stale) {
                        for(const waiting of pendingEvents.values())if(waiting.record===record)waiting.progressAt=now();
						const pending = pendingEvents.get(record.id + "\n" + String(data.eventId || ""));
						if (pending && pending.record === record) {
							pending.progressAt = now();
							if (record.mvuDataTimer) record.mvuProgressAt = now();
						}
					}
					// Readiness follows acknowledged persistence, not an iframe's speculative variables.
					if (result && result.updated === true && !result.stale && !result.transactional && result.context && records.get(record.id) === record
						&& result.context.chatId === record.context.chatId
						&& Number(result.context.lifecycleRevision) === Number(record.context.lifecycleRevision)
						&& Number(result.context.stateRevision) >= Number(record.context.stateRevision)) {
						record.context = decorateHelperContext(result.context, record.context);
						syncMvuDataReadiness(record);
					}
					if(data.method==='tavernHelperAudio'&&result.helperAudio){const player=tavernAudioController(record.sessionId,hostWindow,invoke);void player.apply(result.helperAudio,mutationArgs.command);result.helperAudio=player.snapshot();}
                    if(data.method==='setTavernMvuActivity' && typeof result?.mvuExtraAnalysis==='boolean' && records.get(record.id)===record) {
                        for(const peer of records.values()) {peer.context.mvuExtraAnalysis=result.mvuExtraAnalysis;post(peer,{type:'dsh-tavern-helper-context',context:peer.context});}
                    }
                    post(record, { type: "dsh-tavern-helper-response", requestId: data.requestId, ok: true, result: result });
                    if(data.method==='publishTavernSpAuthorityCache'&&records.get(record.id)===record)reportMutation(record.sessionId,data.method,result);
					if ((data.method === "setTavernMvuActivity" || data.method === "tavernHelperWorldbookLibrary" || data.method === "mutateTavernHelperHistory" || data.method === "editTavernRuntimeScripts" || data.method === "fillTavernScriptDatabase" || data.method === "commitTavernScriptDatabase" || data.method === "changeTavernScriptLibrary" || data.method === "updateTavernHelperPrompts" || data.method === "updateTavernHelperVariables" || data.method === "updateTavernHelperMessages" || data.method === "createTavernHelperMessages" || data.method === "patchTavernHelperWorldbook" || data.method === "replaceTavernHelperWorldbook" || data.method === "saveTavernExtensionSettings" || data.method === "saveTavernWorldInfo" || data.method === "saveTavernChatData") && result && result.updated !== false && result.stale !== true && records.get(record.id) === record) reportMutation(record.sessionId, data.method, result);
				}, function (error) {
                    record.rpcInFlight = Math.max(0, record.rpcInFlight - 1);
					post(record, { type: "dsh-tavern-helper-response", requestId: data.requestId, ok: false, error: String(error && error.message || error) });
				});
			}
			function openScriptUi(event) { if (event.detail?.sessionId !== activeSessionId) return; const kind = event.detail?.kind || "companion"; requestedUi.add(kind);const record = kind.startsWith('script:')?Array.from(records.values()).find(r=>r.scripts.has(kind.slice(7))):Array.from(records.values()).find(r => r.uiKind === kind) || (kind==='shared'?records.get('shared'):null);if(record){openRecordUi(record);if(kind==='preset'&&event.detail?.quick)post(record,{type:'dsh-tavern-izumi-open',quick:true})} }
            function audioChanged(event){if(event.detail?.sessionId!==activeSessionId)return;for(const record of records.values()){record.context.helperAudio=event.detail.helperAudio;post(record,{type:'dsh-tavern-helper-context',context:{chatId:record.context.chatId,lifecycleRevision:record.context.lifecycleRevision,helperAudio:event.detail.helperAudio}})}}
            hostWindow.addEventListener('dsh-tavern-audio-state',audioChanged);
            hostWindow.addEventListener("dsh-tavern-open-script-ui", openScriptUi);
            hostWindow.addEventListener("message", receive);
            function guardPendingSettings(event) { if ([...records.values()].some(record => record.storagePending || record.storageFailed || record.facadePending || record.facadeFailed)) { event.preventDefault(); event.returnValue = ''; } }
            hostWindow.addEventListener('beforeunload', guardPendingSettings);
			return Object.freeze({
				sync: sync,
				emit: emit,
                ownedState:function(){
                    const record=[...records.values()].find(item=>!item.remoteOwner&&item.scripts.has('extension-sp-database'));
                    if(!record)return null;
                    const script=record.scripts.get('extension-sp-database');
                    const started=record.readyAnnounced===true&&!record.initializationWorkPending&&!record.initializationWorkWaiting&&!record.initializationWorkFailed&&!record.initializationWorkTimedOut&&!record.initializationCancelled&&!record.initializationFailed&&!script.initializationFailed;
                    return {loaded:record.loaded,subscriptionsReady:record.subscriptionsReady,subscriptions:[...record.subscriptions],databaseReady:record.databaseReady===true,ready:record.databaseReady===true&&started,
                        ...(started&&record.cacheRetryAvailable===true&&records.size===1&&record.databaseReady===false?{cacheRetryAvailable:true}:{}),
                        lifecycleRevision:Number(record.context.lifecycleRevision||0),chatId:record.context.chatId,sourceDigest:script.sourceDigest,contextRevision:record.context.contextRevision||'',databaseTemplates:record.databaseCatalog||[],initializationFailed:record.initializationFailed===true||record.initializationWorkFailed===true||script.initializationFailed===true,actualInitializationError:script.initializationFailed?String(script.initializationError||'SP 原包初始化失败'):record.initializationWorkFailed?String(record.initializationWorkError||'SP 原包初始化工作失败'):''};
                },
                emitOwned:async function(event){
                    if(options?.spOwned!==true&&options?.ownedSp!==true)throw Error('当前执行器不是 SP 持久执行者');
                    const diagnostics=[],args=await emit(event.name,event.args,event.context,diagnostics,event.eventId,event.excludedScriptIds,['extension-sp-database']);
                    return {completed:true,args,diagnostics};
                },
                commandOwned:function(operation){
                    if(options?.spOwned!==true&&options?.ownedSp!==true)return Promise.reject(Error('当前执行器不是 SP 持久执行者'));
                    if(operation?.kind==='game-state'){
                        const originals=[...records.values()].filter(record=>!record.remoteOwner&&record.scripts.has('extension-sp-database'));
                        if(originals.length!==1)throw Error('SP 原包窗口缺失或不唯一');
                        const record=originals[0];
                        if(!record.loaded||record.initializationFailed)throw Error('SP 原包窗口尚未可接收表面回执');
                        post(record,{type:'dsh-tavern-sp-game-state',ready:operation.ready===true,...operation.composerEpoch===undefined?{}:{composerEpoch:operation.composerEpoch}});
                        return {delivered:true};
                    }
                    return databaseProviders.requestPanel(activeSessionId,operation);
                },
                openOwnedUi:function(){const record=[...records.values()].find(item=>!item.remoteOwner&&item.scripts.has('extension-sp-database'));if(!record)throw Error('SP 原界面不存在');openRecordUi(record);return {opened:true};},
                displayedMessageRecipients: function() {
                    const eligible=[...records.values()].filter(record=>record.trustedCardMode&&!record.uiKind&&!record.initializationFailed);
                    if(eligible.some(record=>!record.loaded||!record.subscriptionsReady||record.initializationWorkPending))return null;
                    return eligible.filter(record=>record.subscriptions.has('CHARACTER_MESSAGE_RENDERED')).flatMap(record=>[...record.scripts.values()].filter(script=>script.subscriptionsReady&&!script.initializationFailed&&script.subscriptions?.has('CHARACTER_MESSAGE_RENDERED')).map(script=>script.id));
                },
                presentDisplayedMessage: async function(target,eventId,current,context,scriptIds) {
                    const eligible=Array.from(records.values()).filter(record=>record.trustedCardMode && !record.uiKind && !record.initializationFailed);
                    if(options?.background===true || target.identity.sessionId!==activeSessionId || !current())throw new Error('正文显示执行窗口已失效');
                    if(eligible.some(record=>!record.loaded||!record.subscriptionsReady||record.initializationWorkPending))return {pending:true};
                    const recipients=eligible.filter(record=>!record.initializationFailed && record.subscriptions.has('CHARACTER_MESSAGE_RENDERED') && (!scriptIds||[...record.scripts.keys()].some(id=>scriptIds.includes(id))));
                    if(!recipients.length)return {handled:false};
                    target.begin();
                    const diagnostics=[];
                    try {
                        for(const record of recipients) {
                            if(!current()||!target.current()||Number(record.context?.lifecycleRevision||0)!==target.identity.lifecycleRevision)throw new Error('正文显示版本已变化');
                            record.displayTarget=target;record.displayCurrent=current;
                            try {await emitToRecord(record,'CHARACTER_MESSAGE_RENDERED',[target.identity.messageId],context,diagnostics,eventId,null,scriptIds);}
                            finally {record.displayTarget=null;record.displayCurrent=null;}
                        }
                        if(!current()||!target.current())throw new Error('正文显示执行窗口已变化');
                        target.seal();return {handled:true,args:[target.identity.messageId],diagnostics};
                    } catch(error) {target.abort(error);reportError('正文显示改写',error);throw error;}
                },
                setUnloadAccess: value=>{unloadAccess=value;},
                prepareUnload: function(){
                    try{
                        if(!records.size||pendingEvents.size)return false;
                        let originals=0;const actual=[];
                        for(const record of records.values()){
                            if(record.remoteOwner)continue;
                            if(record.sessionId!==activeSessionId||record.rpcInFlight||record.storagePending||record.storageFailed||record.facadePending||record.facadeFailed||!record.loaded||!record.subscriptionsReady||record.initializationFailed||record.initializationWorkPending||record.initializationWorkWaiting||record.initializationWorkFailed||record.initializationWorkTimedOut||[...record.scripts.values()].some(script=>!script.loaded||!script.subscriptionsReady||script.initializationFailed))return false;
                            for(const script of record.scripts.values())actual.push({scriptId:script.id,sourceDigest:script.sourceDigest||script.content});
                            if(record.scripts.has('extension-sp-database')&&!record.remoteOwner)originals++;
                        }
                        if(originals!==1&&![...records.values()].some(record=>record.remoteOwner))return false;
                        const expected=unloadAccess?.participants||[];
                        if(actual.length!==expected.length||actual.some(p=>!expected.some(e=>e.scriptId===p.scriptId&&e.sourceDigest===p.sourceDigest))||new Set(actual.map(p=>p.scriptId)).size!==actual.length)return false;
                        // Each realm proves and fences its own local persistence;
                        // an opaque/dirty/missing participant never votes.
                        return true;
                    }catch(_){return false;}
                },
                drain: function(options){
                    const original=[...records.values()].filter(record=>!record.remoteOwner&&record.scripts.has('extension-sp-database'));
                    // An original package that is absent, never finished loading or failed
                    // to initialize has handled no event and holds nothing a save could
                    // persist; no retry could ever save from it. Releasing it is not an
                    // acknowledged save, and it must not retain its game's lease forever.
                    if(original.length===0||original.length===1&&(!original[0].loaded||!original[0].subscriptionsReady||original[0].initializationFailed))return Promise.resolve({drained:false,originalUnavailable:true});
                    // A package that did run must be drained through its own listener.
                    if(original.length!==1||!original[0].subscriptions.has('DSH_SP_DRAIN'))return Promise.reject(new Error('SP 原包保存执行者未就绪；未确认保存，实例已保留'));
                    return emit("DSH_SP_DRAIN",[options||{}],undefined,undefined,undefined,undefined,["extension-sp-database"]);
                },
                cancelInitialization: function (message) {
                    if(!mvuDependency)return;
                    mvuStoppedScope={sessionId:activeSessionId,lifecycleRevision:Number(records.values().next().value?.context?.lifecycleRevision||0),reason:String(message||'脚本初始化已取消，变量结算已暂停')};
                    for(const record of records.values()){
                        record.initializationCancelled=true;
                        record.mvuStartCancelled=String(message||'脚本初始化已取消');
                        post(record,{type:'dsh-tavern-mvu-start-cancel',error:record.mvuStartCancelled});
                        const unfinished=Array.from(record.scripts.values()).filter(script=>script.id!==record.mvuCoreId&&!script.subscriptionsReady&&!script.initializationFailed);
                        if(!unfinished.length)continue;
                        for(const script of unfinished){script.initializationFailed=true;script.initializationError=String(message||'脚本初始化已取消');}
                        post(record,{type:'dsh-tavern-mvu-start-cancel',error:message||'脚本初始化已取消'});
                        if(record.initializationTimer)hostWindow.clearTimeout(record.initializationTimer);record.initializationTimer=null;
                    }
                    publishInitializationState();
                },
				retryMvuLoad: function () {
					const record = records.get("shared");
					if (!record || !record.mvuLoadState || !record.mvuLoadState.canRetry) return false;
					const core = record.scripts.get(record.mvuCoreId);
                    if (core) { core.initializationFailed = false; core.initializationError = ''; }
                    record.initializationFailed = false;
                    record.mvuGlobalInitialized = false;
                    record.mvuEpoch = ++mvuDependencyEpoch;
                    record.mvuLoadState = { phase: "loading", canRetry: false, attempt: 1 };
                    publishMvuDependencyState(); publishInitializationState();
					onMvuLoadState(record.mvuLoadState);
					post(record, { type: "dsh-tavern-mvu-reload" });
					return true;
				},
				flushCompatibilityDiagnostics: function () { return Promise.all(Array.from(records.values()).map(flushCompatibility)); },
				networkSources: function (frame) {
					return Array.from(records.values()).filter(record=>frame?record.frame===frame:record.trustedCardMode).flatMap(record=>Array.from(record.scripts.keys()));
				},
				triggerButton: function (scriptId, name) {
					const record = Array.from(records.values()).find(r => r.scripts.has(String(scriptId)));
					if (!record) return Promise.reject(new Error("人物卡脚本尚未运行"));
					return emitToRecord(record, buttonEvent(scriptId, name), [], record.context);
				},
				dispose: function () { releaseSpNativeInput();hostWindow.removeEventListener('dsh-tavern-database-panel-command',databasePanelCommand);hostWindow.removeEventListener('beforeunload', guardPendingSettings); hostWindow.removeEventListener("dsh-tavern-open-script-ui", openScriptUi);hostWindow.removeEventListener("dsh-tavern-audio-state",audioChanged); hostWindow.removeEventListener("message", receive); clear(); releaseHostStylesheetBridge(); },
				inspect: function () {
					const record = records.get("shared");
					const scripts = Array.from(records.values()).flatMap(r => Array.from(r.scripts.values()).map(function (script) { return { id: script.id, system:script.system, loaded: script.loaded, subscriptionsReady: script.subscriptionsReady, initializationFailed: script.initializationFailed, ...(r.mvuFirstStartWaiting === true && r.mvuGateAttempt !== true && !script.subscriptionsReady && !script.initializationFailed ? { awaitingCore: true } : {}) }; }));
					// R8 1.5: this core attempt ended without a usable core (retryable or terminal).
					const mvuCoreFailed = Boolean(record && record.mvuCoreId && (record.scripts.get(record.mvuCoreId)?.initializationFailed === true || mvuInitializationError(record) || ["failed", "error"].includes(record.mvuLoadState?.phase)));
					// An exhausted core download waits for the manual retry; it is not a terminal
					// initialization failure. Companions are still told the core failed, but the
					// runtime only reports "not ready", so settlements defer and resume after the retry.
					const downloadPaused = record?.mvuLoadState?.phase === "failed" && record.mvuLoadState.canRetry === true;
					const ownedInitializationError=(options?.ownedSp===true||options?.spOwned===true)?[...records.values()].filter(item=>!item.remoteOwner).map(item=>item.scripts.get('extension-sp-database')).find(script=>script?.initializationFailed):null;
					const initializationError = ownedInitializationError?String(ownedInitializationError.initializationError||'SP 原包初始化失败'):downloadPaused ? "" : mvuInitializationError(record);
					// Successful startup is stronger than subscription readiness. An
					// in-flight or failed CHAT_CHANGED must not consume CHAT_CREATED.
					const localRecords = [...records.values()].filter(item=>!item.remoteOwner);
					const readyChat = localRecords[0]?.context?.chatId;
					const chatReadyId = readyChat && localRecords.every(item=>item.context?.chatId===readyChat &&
						item.readyAnnounced && item.subscriptionsReady && !item.initializationWorkPending &&
						!item.initializationWorkFailed && !item.initializationWorkWaiting && !item.initializationWorkTimedOut && !item.initializationFailed &&
						[...item.scripts.values()].every(script=>script.subscriptionsReady && !script.initializationFailed)) ? readyChat : '';
					const spReadiness=(options?.ownedSp===true||options?.spOwned===true)?{
						spDatabaseReady:localRecords.some(item=>item.scripts.has('extension-sp-database')&&item.databaseReady===true),
						...(chatReadyId&&records.size===1&&localRecords[0]?.cacheRetryAvailable===true?{spCacheRetryAvailable:true}:{})
					}:{};
					return { sessionId: activeSessionId, chatReadyId, lifecycleRevision:Number(record?.context?.lifecycleRevision||0), ...spReadiness, ...(mvuCompanionFailure()?{initializationBlocked:true,initializationBlockReason:mvuCompanionFailure()}:{}), frameCount: records.size, scriptIds: scripts.map(function (script) { return script.id; }), localScriptIds:[...records.values()].filter(record=>!record.remoteOwner).flatMap(record=>[...record.scripts.keys()]), scripts: scripts, ...(record && record.mvuCoreId ? { mvuDataReady: mvuDataReady(record), mvuVersionSelection:record.mvuVersionSelection } : {}), ...(record && record.mvuLoadState ? { mvuLoadState: record.mvuLoadState } : {}), ...(mvuCoreFailed ? { mvuCoreFailed: true } : {}), ...(initializationError ? { initializationError: initializationError } : {}) };
				}
			});
		}
