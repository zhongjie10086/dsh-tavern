function installTavernCompatibilityDiagnostics(options) {
	const counts = new Map();
	for (const entry of options.catalog || []) {
		const target = options.surfaces[entry.surface];
		if (!target || !["noop", "reject", "missing"].includes(entry.policy)) continue;
		// An older catalog can still contain entries that this host implements.
		if (Object.hasOwn(target,entry.name)) continue;
		function record(args) {
			const scriptId = options.currentScript().id;
			const key = scriptId + "\n" + entry.id;
			const count = Math.min(Number.MAX_SAFE_INTEGER, (counts.get(key) || 0) + 1);
			counts.set(key, count);
			// typeof never traverses plugin objects, invokes getters or serializes secrets.
			const argumentTypes = Array.from(args).slice(0, 12).map(value => value === null ? "null" : typeof value);
			options.post({ type: "dsh-tavern-helper-compatibility", scriptId: scriptId, capabilityId: entry.id, count: count, argumentTypes: argumentTypes });
		}
		if (entry.policy === "missing") {
			// Preserve typeof-based fallbacks. This records a lookup, never a successful call.
			Object.defineProperty(target, entry.name, { configurable: true, get: function () { record([]); return undefined; },
				set: function (value) { Object.defineProperty(target, entry.name, { value: value, configurable: true, writable: true }); } });
		} else target[entry.name] = function () {
			record(arguments);
			if (entry.policy === "reject") {
				const error = new Error("[unsupported] " + entry.id + " 尚未实现，操作未执行");
				error.code = "TAVERN_CAPABILITY_UNSUPPORTED";
				throw error;
			}
		};
		// Helper scripts also use the same APIs as bare window globals.
		if (entry.surface === "TavernHelper") Object.defineProperty(options.window, entry.name, {
			configurable: true, get: function () { return target[entry.name]; }, set: function (value) { target[entry.name] = value; }
		});
	}
}

function installTavernHelperFacade(options) {
	const nativeWorldInfoSnapshots = new WeakMap();
            const nativeWorldInfoEntrySnapshots = new WeakMap();
	const nativeWorldInfoByName = new Map();
	const functionTools = new Map();
	const { window, copy, context, request: call, Popup: HelperPopup } = options;
            const nativeBooks = options.createWorldbookTransfer?.({ call, native: true, scope: () => String(context().chatId) + ':' + String(context().lifecycleRevision) });
	let chatSaveState={pending:0,failed:0},settingsPending=0,settingsFailed=false;
	function reportSaveState(){try{options.post?.({type:'dsh-tavern-facade-save-state',pending:chatSaveState.pending+settingsPending,failed:chatSaveState.failed+(settingsFailed?1:0)});}catch(_) {}}
	const chatData = options.createChatData({ copy: copy, context: context, request: call,onSaveState(value){chatSaveState=value;reportSaveState();} });
	const extensionSettings = Object.assign(Object.create(null), copy(context().extensionSettings || {}));
	// Tavern applies enabled card regexes without ST's per-avatar opt-in.
	// Project that host-owned permission without persisting a fabricated setting.
	const visibleExtensionSettings = new Proxy(extensionSettings, {
		get: function (target, key) {
			if (key !== "character_allowed_regex") return target[key];
			const allowed = Array.isArray(target[key]) ? target[key].slice() : [];
			const character = context().character;
			if (character && typeof character === "object") {
				const avatar = character.avatar || String(character.path || "");
				if(context().characterRegexesEnabled===false)return allowed.filter(name=>name!==avatar);
				if (!allowed.includes(avatar)) allowed.push(avatar);
			}
			return allowed;
		}
	});
	let savedExtensionSettings = copy(extensionSettings);
	let settingsTail = Promise.resolve();
	const settingOwn=(value,key)=>Object.prototype.hasOwnProperty.call(value||{},key)&&value[key]!==undefined;
	function settingAt(value,path){const parent=path.length===2?value.__userscripts:value,key=path.at(-1);return {present:settingOwn(parent,key),value:parent?.[key]};}
	function comparableSetting(item,path){let value=item.value;if(path[0]==='EjsTemplate'&&value&&typeof value==='object'){value=Object.assign({},value);delete value.enabled;delete value.runtimeReady;}return [item.present,item.present?value:null];}
	function settingCanonical(value){return JSON.stringify(value,function(_key,v){return v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v;});}
	function applySetting(target,item){
		let parent=target;if(item.path.length===2){if(!target.__userscripts||typeof target.__userscripts!=='object')Object.defineProperty(target,'__userscripts',{value:Object.create(null),enumerable:true,writable:true,configurable:true});parent=target.__userscripts;}
		const key=item.path.at(-1);if(!item.present){delete parent[key];return;}
		const source=Object.create(null),current=Object.create(null);Object.defineProperty(source,key,{value:item.value,enumerable:true});if(settingOwn(parent,key))Object.defineProperty(current,key,{value:parent[key],enumerable:true,writable:true,configurable:true});reconcileSettings(current,source);Object.defineProperty(parent,key,{value:current[key],enumerable:true,writable:true,configurable:true});
	}
	function settingPaths(){
		const paths=[];
		for(const key of new Set(Object.keys(savedExtensionSettings).concat(Object.keys(extensionSettings)))){
			if(key==='__userscripts'){for(const owner of new Set(Object.keys(savedExtensionSettings[key]||{}).concat(Object.keys(extensionSettings[key]||{}))))paths.push([key,owner]);}
			else paths.push([key]);
		}
		return paths;
	}
	function settingsUsePatches(){return context().extensionSettingsProtocol===2&&window.crypto?.subtle&&window.TextEncoder;}
	// Match the store's canonical setting hash. Most values already have
	// identical JSON, so only sort keys after a byte-level mismatch.
	function sameSetting(left,right){
		return JSON.stringify(left)===JSON.stringify(right)||settingCanonical(left)===settingCanonical(right);
	}
	function settingsArePersisted(){
		if(!settingsUsePatches())return settingCanonical(extensionSettings)===settingCanonical(savedExtensionSettings);
		return settingPaths().every(path=>sameSetting(comparableSetting(settingAt(savedExtensionSettings,path),path),comparableSetting(settingAt(extensionSettings,path),path)));
	}
	async function saveSettingsPatch(retryCall = call){
		const patches=[],submitted=new Map();
		for(const path of settingPaths()){
			const before=comparableSetting(settingAt(savedExtensionSettings,path),path),after=comparableSetting(settingAt(extensionSettings,path),path);
			if(sameSetting(before,after))continue;
			const stable=copy(after),hash=Array.from(new Uint8Array(await window.crypto.subtle.digest('SHA-256',new window.TextEncoder().encode(settingCanonical(before))))).map(b=>b.toString(16).padStart(2,'0')).join('');
			const item={path:path,expectedHash:hash,present:stable[0],...(stable[0]?{value:stable[1]}:{})};patches.push(item);submitted.set(JSON.stringify(path),stable);
		}
		if(!patches.length)return copy(savedExtensionSettings);
		const result=await retryCall('saveTavernExtensionSettings',{settingsPatches:patches});
		if(!result||!Array.isArray(result.settingsPatches)||result.settingsPatches.length!==patches.length)throw new Error('插件设置未保存');
		for(const item of result.settingsPatches){const before=submitted.get(JSON.stringify(item.path));if(!before)throw new Error('插件设置回执不匹配');if(sameSetting(comparableSetting(settingAt(extensionSettings,item.path),item.path),before))applySetting(extensionSettings,item);applySetting(savedExtensionSettings,item);}
		window.__dshOriginalDatabaseCatalogChanged?.();return copy(savedExtensionSettings);
	}
	// Keep plugin-held object references stable when acknowledging persisted settings.
	function reconcileSettings(target, source) {
		for (const key of Object.keys(target)) if (!Object.prototype.hasOwnProperty.call(source, key)) delete target[key];
		for (const key of Object.keys(source)) {
			const value = source[key], previous = Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;
			if (value && previous && typeof value === "object" && typeof previous === "object" && Array.isArray(value) === Array.isArray(previous)) {
				reconcileSettings(previous, value);
				if (Array.isArray(previous)) previous.length = value.length;
			} else Object.defineProperty(target, key, { value: copy(value), enumerable: true, configurable: true, writable: true });
		}
	}
	let settingsNotice = null, settingsNoticeTimer = null;
	function requestSettingsSave(debounced) {
		// ST's DEFAULT_SAVE_EDIT_TIMEOUT is 1000 ms. Keep disk writes immediate
		// for unload safety and coalesce only their debounced completion event.
		settingsNotice = { due: Date.now() + (debounced ? 1000 : 0) };
		if (settingsNoticeTimer !== null) window.clearTimeout(settingsNoticeTimer);
		settingsNoticeTimer = null;
		return saveExtensionSettings();
	}
	function notifySavedSettings() {
		const notice = settingsNotice;
		if (!notice || settingsPending || settingsFailed || settingsNoticeTimer !== null) return;
		if (!options.localEvents.hasLocal('SETTINGS_UPDATED')) { settingsNotice = null; return; }
		function dispatch() {
			settingsNoticeTimer = null;
			if (settingsNotice !== notice || settingsPending || settingsFailed || !settingsArePersisted()) return;
			settingsNotice = null;
			// This receipt covers only the settings in this frame. A different
			// frame can still have an outstanding or rejected write to its own view.
			options.localEvents.emitLocal('SETTINGS_UPDATED').catch(error => console.error(error));
		}
		const remaining = notice.due - Date.now();
		if (remaining > 0) settingsNoticeTimer = window.setTimeout(dispatch, remaining);
		else dispatch();
	}
	function saveExtensionSettings(retryCall = call) {
		// Serialize calls without an unload-sensitive debounce timer. Capture at execution
		// time so a burst of legacy fire-and-forget calls saves the newest edits.
		settingsPending++;reportSaveState();
		const task = settingsTail.catch(function () {}).then(async function () {
			if(settingsUsePatches())return saveSettingsPatch(retryCall);
			const submitted = JSON.parse(JSON.stringify(extensionSettings));
                    if (JSON.stringify(submitted) === JSON.stringify(savedExtensionSettings)) return copy(savedExtensionSettings);
			const result = await retryCall("saveTavernExtensionSettings", { settings: submitted, expectedSettings: savedExtensionSettings });
			if (!result || !result.extensionSettings) throw new Error("插件设置未保存");
			const remote = result.extensionSettings;
			for (const key of new Set(Object.keys(submitted).concat(Object.keys(remote)))) {
				// Edits made while the write was in flight stay dirty for the next call.
				if (JSON.stringify(extensionSettings[key]) !== JSON.stringify(submitted[key])) continue;
				if (Object.prototype.hasOwnProperty.call(remote, key)) {
					const patch = Object.create(null); patch[key] = remote[key];
					const current = Object.create(null);
					if (Object.prototype.hasOwnProperty.call(extensionSettings, key)) current[key] = extensionSettings[key];
					reconcileSettings(current, patch);
					Object.defineProperty(extensionSettings, key, { value: current[key], enumerable: true, configurable: true, writable: true });
				} else delete extensionSettings[key];
			}
			savedExtensionSettings = copy(remote);
                    window.__dshOriginalDatabaseCatalogChanged?.();
			return copy(remote);
		});
		const tracked=task.then(function(result){settingsPending--;settingsFailed=false;reportSaveState();notifySavedSettings();return result;},function(error){settingsPending--;settingsFailed=true;reportSaveState();throw error;});
		settingsTail = tracked;
		tracked.catch(function (error) { console.error(error); });
		return tracked;
	}
	// Both entry points reference the same functions; plugin wrappers stay visible to each other.
	const helper = {};
	const helperNames = ["triggerSlash","getIframeName","getMessageId","reloadIframe","errorCatched","formatAsDisplayedMessage","formatAsTavernRegexedString","isCharacterTavernRegexesEnabled","registerMacroLike","unregisterMacroLike","isPresetSystemPrompt","isPresetPlaceholderPrompt","isPresetNormalPrompt","getGlobalWorldbookNames","rebindGlobalWorldbooks","rebindCharWorldbooks","getChatWorldbookName","rebindChatWorldbook","getOrCreateChatWorldbook","createWorldbook","createOrReplaceWorldbook","deleteWorldbook","deleteLorebook","createLorebook","setCurrentCharLorebooks","getChatLorebook","setChatLorebook","getOrCreateChatLorebook","replaceLorebookEntries","updateLorebookEntriesWith","generate", "stopGenerationById", "stopAllGeneration", "getModelList", "getProxyPresetNames", "getScriptTrees", "replaceScriptTrees", "updateScriptTreesWith", "getAllEnabledScriptButtons", "generateRaw", "injectPrompts", "uninjectPrompts", "getScriptId", "getScriptName", "getScriptWorldbookName", "getScriptInfo", "replaceScriptInfo", "getScriptButtons", "replaceScriptButtons", "updateScriptButtonsWith", "appendInexistentScriptButtons", "getButtonEvent", "getCharData", "getCurrentCharacterName", "getCurrentMessageId", "getLastMessageId", "getChatMessages", "setChatMessages", "createChatMessages", "deleteChatMessages", "rotateChatMessages", "getVariables", "getAllVariables", "replaceVariables", "insertOrAssignVariables", "insertVariables", "updateVariablesWith", "deleteVariable", "getTavernRegexes", "replaceTavernRegexes", "updateTavernRegexesWith", "importRawTavernRegex", "replaceWorldbook", "createWorldbookEntries", "deleteWorldbookEntries", "setLorebookEntries", "createLorebookEntries", "deleteLorebookEntries", "getLorebooks", "getWorldbookNames", "getCharWorldbookNames", "getWorldbook", "getLorebookEntries", "getCharLorebooks", "getCurrentCharPrimaryLorebook", "getLorebookSettings", "setLorebookSettings", "updateWorldbookWith", "getTavernHelperVersion", "getFrontendVersion", "substitudeMacros"];
		helperNames.push('getTavernVersion','placeholder_prompt_default_order','builtin_prompt_default_order','getCurrentCharacterId','getTavernFile','uploadTavernFile','deleteTavernFile');
	helperNames.push('isInstalledExtension','retrieveDisplayedMessage','getPreset','getPresetNames','getLoadedPresetName','replacePreset','updatePresetWith','createOrReplacePreset','loadPreset');
	helperNames.push('getAudioList','getAudioSettings','getCurrentAudio','playAudio','pauseAudio','replaceAudioList','appendAudioList','setAudioSettings');
	for (const name of new Set(helperNames.concat(['iframe_events','tavern_events']))) Object.defineProperty(helper, name, { enumerable: true, configurable: true, get: function () { return window[name]; }, set: function (value) { window[name] = value; } });
	window.TavernHelper = helper;
	const eventSource = { on: window.eventOn, once: window.eventOnce, off: window.eventOff, removeListener: window.eventOff, makeFirst: window.eventMakeFirst, makeLast: window.eventMakeLast, emit: window.eventEmit };
	// Reuse the owner's persistent storage queue. Clear only this namespace.
	const accountPrefix='st-account:';
	const accountKeys=()=>Object.keys(window.localStorage).filter(key=>key.startsWith(accountPrefix));
	const accountStorage=Object.freeze({
		getItem:key=>window.localStorage.getItem(accountPrefix+key),
		setItem:(key,value)=>window.localStorage.setItem(accountPrefix+key,value),
		removeItem:key=>window.localStorage.removeItem(accountPrefix+key),
		clear(){for(const key of accountKeys())window.localStorage.removeItem(key)},
		key:index=>accountKeys()[index]?.slice(accountPrefix.length)??null,
		get length(){return accountKeys().length}
	});
    async function writeExtensionFields(characterId, changes) {
        if(characterId!==0||!context().character)throw Error('只能保存当前角色的扩展绑定');
        if(!changes.length)return true;
        const key='dsh_card_extensions:'+options.currentScript().id;
        const metadata=chatData.metadata(),next={...metadata[key]};
        // Validate the complete edit before marking any private overlay dirty.
        for(const [field,value] of changes){
            if(typeof field!=='string'||!field||['__proto__','constructor','prototype'].includes(field))throw Error('角色扩展字段无效');
            next[field]=value===null?{present:false}:{present:true,value:copy(value)};
        }
        metadata[key]=next;
        await chatData.save();
        return true;
    }
	const sillyTavern = {
		accountStorage,
		extensionPromptRoles:Object.freeze({SYSTEM:0,USER:1,ASSISTANT:2}),
		extensionPromptTypes:Object.freeze({NONE:-1,IN_PROMPT:0,IN_CHAT:1,BEFORE_PROMPT:2}),
		setExtensionPrompt(key,value,position,depth,scan=false,role=0,filter=null){
      const id=options.currentScript().id+':'+key;
      if(!value){window.uninjectPrompts([id]);return}
      const placement=({'-1':'none',0:'after_prompt',1:'in_chat',2:'before_prompt'})[position],speaker=['system','user','assistant'][role];
      if(!placement||!speaker||filter!=null)throw Error('扩展提示词位置、角色或过滤器暂不支持');
      window.injectPrompts([{id,content:String(value),position:placement,depth,role:speaker,should_scan:scan}]);
    },
		registerMacro:(...args)=>window.__dshStMacros.register(...args),
		unregisterMacro:(...args)=>window.__dshStMacros.unregister(...args),
		get macros(){return window.__dshStMacros},
		// Older installed extensions use Object.create(getContext()) and provide
		// an own legacy wrapper. Keep the actual shared host immutable.
		get executeSlashCommands(){return window.executeSlashCommandsWithOptions},
		set executeSlashCommands(value){
			if(this===sillyTavern)throw TypeError('共享命令入口不可覆盖');
			Object.defineProperty(this,'executeSlashCommands',{value,enumerable:true,writable:true,configurable:true});
		},
		get event_types(){return window.tavern_events},
		get chat_metadata(){return chatData.metadata()},
		get extension_settings(){return this.extensionSettings},
		get this_chid(){return this.characterId},
		get worldInfoNames(){return window.getWorldbookNames()},
		saveChatDebounced:chatData.save,
		TavernHelper: helper,
		getContext: function () { return sillyTavern; },
                getPresetManager: function(apiId){return window.__dshGetNativePresetManager(apiId);},
		eventSource: eventSource,
		eventTypes: window.tavern_events,
		Popup: HelperPopup,
		POPUP_TYPE: Object.freeze({ DISPLAY: "display", TEXT: "text", CONFIRM: "confirm", INPUT: "input" }),
		POPUP_RESULT: Object.freeze({ AFFIRMATIVE: 1, NEGATIVE: 0, CANCELLED: null, CUSTOM1: 2 }),
		extensionSettings: visibleExtensionSettings,
		// These ST rewriting/media restrictions are disabled in Tavern rendering.
		powerUserSettings: Object.freeze({ auto_fix_generated_markdown: false, trim_sentences: false, forbid_external_media: false, encode_tags: false }),
		get characters() {
			const character = context().character;
			if (!character || typeof character !== "object") return [];
			const current = copy(character);
			if (!current.avatar) current.avatar = String(current.path || "");
                    current.data||=copy(current);current.data.extensions||={};
                    for(const [key,fields]of Object.entries(chatData.metadata()))if(key.startsWith('dsh_card_extensions:'))for(const [field,record]of Object.entries(fields||{})){if(record.present)Object.defineProperty(current.data.extensions,field,{value:copy(record.value),enumerable:true,writable:true,configurable:true});else delete current.data.extensions[field]}
			Object.defineProperty(current,'json_data',{configurable:true,enumerable:true,get(){
				return JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',data:this.data});
			}});
			return [current];
		},
		get characterId() { return context().character && typeof context().character === "object" ? 0 : undefined; },
		chatCompletionSettings: {},
                getChatCompletionModel: function () { const model = context().mainModel; return model && typeof model.model === 'string' ? model.model : ''; },
		ToolManager: Object.freeze({ isToolCallingSupported: function () { return false; } }),
		isToolCallingSupported: function () { return false; },
		canPerformToolCalls: function () { return false; },
		registerFunctionTool: function (tool) {
			if (!tool || typeof tool !== "object" || Array.isArray(tool)) throw new TypeError("Function Tool 定义无效");
			const name = String(tool.name || "").trim();
			if (!name) throw new TypeError("Function Tool 名称不能为空");
			if (typeof tool.action !== "function") throw new TypeError("Function Tool action 必须是函数");
			if (!tool.parameters || typeof tool.parameters !== "object" || Array.isArray(tool.parameters)) throw new TypeError("Function Tool parameters 必须是 JSON Schema 对象");
			functionTools.set(name, tool);
		},
		unregisterFunctionTool: function (name) { functionTools.delete(String(name || "")); },
		getCurrentChatId: function () { return String(context().legacyChatFileName || context().chatId || ""); },
		getCurrentLocale: function () { return "zh-CN"; },
                openCharacterChat: async function(name){const result=(await call('tavernHelperChatFiles',{operation:{path:'open',body:{name}}})).value;options.post({type:'dsh-tavern-helper-open-chat',targetSessionId:result.sessionId,mode:result.mode});return true;},
                getRequestHeaders: function () { return { 'Content-Type': 'application/json' }; },
                mainApi:'openai',
                generateRaw:async function(options){
                    const messages=Array.isArray(options?.prompt)?options.prompt:[{role:'user',content:String(typeof options==='string'?options:options?.prompt||'')}];
                    const data={messages,stream:false};if(options?.responseLength!==undefined)data.max_tokens=options.responseLength;
                    await eventSource.emit('CHAT_COMPLETION_SETTINGS_READY',data);
                    const response=await window.__dshStGenerateRequest(data,options?.signal,{main:true});return (await response.json()).choices[0].message.content;
                },
                executeSlashCommandsWithOptions:(source,options)=>window.executeSlashCommandsWithOptions(source,options),
                get SlashCommandParser(){return window.SlashCommandParser},get SlashCommand(){return window.SlashCommand},get SlashCommandArgument(){return window.SlashCommandArgument},get SlashCommandNamedArgument(){return window.SlashCommandNamedArgument},get ARGUMENT_TYPE(){return window.ARGUMENT_TYPE},
                substituteParams:value=>window.substitudeMacros(String(value)),
                writeExtensionField:(characterId,field,value)=>writeExtensionFields(characterId,[[field,value]]),
		getCharacterCardFields: function () { return copy(sillyTavern.characters[0]?.data || {}); },
		loadWorldInfo: async function (name) {
			const result = nativeBooks ? await nativeBooks.read(name) : await call("loadTavernWorldInfo", { name: name });
			const document = copy(result.worldInfo);
			// The transfer returns a private JSON copy even on a version hit.
			// All three indexes can share it because saves clone before merging.
			const baseline = nativeBooks ? result.worldInfo : copy(document);
			nativeWorldInfoSnapshots.set(document, baseline);
			for (const [uid, entry] of Object.entries(document.entries || {})) {
				if (entry && typeof entry === "object") nativeWorldInfoEntrySnapshots.set(entry, { name: String(name || "current"), uid, value: baseline.entries[uid] });
			}
			nativeWorldInfoByName.set(String(name || "current"), baseline);
			return document;
		},
		saveWorldInfo: async function (name, document) {
			const original = nativeWorldInfoSnapshots.get(document) || nativeWorldInfoByName.get(String(name || "current"));
                    const expected=original&&copy(original);
                    // ST extensions compose a book from earlier and later reads. Only
                    // a newly attached entry keeps its own later read baseline; reading
                    // the book again must never validate stale edits to existing entries.
                    if(expected?.entries&&document?.entries)for(const [uid,entry] of Object.entries(document.entries))if(!Object.hasOwn(expected.entries,uid)){
                        const seen=entry&&typeof entry==='object'&&nativeWorldInfoEntrySnapshots.get(entry);
                        if(seen&&seen.uid===uid&&seen.name===String(name||'current'))Object.defineProperty(expected.entries,uid,{value:copy(seen.value),enumerable:true,writable:true,configurable:true});
                    }
			if (!expected) throw new Error("保存前请先读取世界书");
			const submitted = copy(document);
			const result = nativeBooks ? await nativeBooks.write(name, submitted, expected) : await call("saveTavernWorldInfo", { name, worldInfo: submitted, expectedWorldInfo: expected });
			if (!result || result.updated === false) throw new Error("世界书未保存");
			// A three-way merge may include edits the caller has never seen.
			// Reusing this object must not turn those differences into reversions.
			nativeWorldInfoSnapshots.set(document, submitted);
			nativeWorldInfoByName.set(String(name || "current"), copy(result.worldInfo));
			if (result.worldbook) context().worldbook = copy(result.worldbook);
		},
		callGenericPopup: function (content, type, title, options) {
			// MVU's legacy JSONL compaction is not a DSH history operation. Decline only
			// this maintenance prompt; never delete snapshots or dismiss other confirms.
			const legacyCleanup = typeof content === "string" && (
				content.startsWith("检测到可以清理本聊天文件中的旧变量以减小文件体积，是否清理？") ||
				content.startsWith("Old variables can be removed from this chat to reduce its file size. Clean them now?")
			);
			if (type === "confirm" && legacyCleanup) return Promise.resolve(0);
			return new HelperPopup(content, type, title, options).show();
		},
                // Original SP calls this through SillyTavern.getContext(), while
                // Helper exposes the same authenticated history update on window.
                setChatMessages: function (patches, option) {
                    if (!Array.isArray(patches)) throw new TypeError('消息更新必须是数组');
                    const normalized = copy(patches);
                    for (const patch of normalized) if (patch && Object.prototype.hasOwnProperty.call(patch, 'mes')) {
                        if (Object.prototype.hasOwnProperty.call(patch, 'message') && patch.message !== patch.mes) throw new Error('消息正文别名不一致');
                        patch.message = patch.mes; delete patch.mes;
                    }
                    return window.setChatMessages(normalized, option);
                },
		saveChat: chatData.save,
		reloadCurrentChat: chatData.reload,
		saveMetadata: chatData.save,
		saveMetadataDebounced: chatData.save,
		updateChatMetadata: chatData.updateMetadata,
		saveSettings: () => requestSettingsSave(false),
                saveSettingsDebounced: () => requestSettingsSave(true),
		// ST answers from the device class; scripts use it to pick a layout. (upstream cce921e1)
		isMobile: function () {
			try { return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.matchMedia("(pointer: coarse) and (max-width: 1000px)").matches; }
			catch (_) { return false; }
		}
	};
	Object.defineProperties(sillyTavern, {
		chatId: { enumerable: true, get: function () { return String(context().legacyChatFileName || context().chatId || ""); } },
		name1: { enumerable: true, get: function () { return String(context().playerName || "你"); } },
		chat: { enumerable: true, get: chatData.chat },
		chatMetadata: { enumerable: true, get: chatData.metadata },
		name2: { enumerable: true, get: function () { return String(context().characterName || "角色"); } }
	});
            options.installSpHostGeneration?.(window, sillyTavern, {context,request:call,owner:options.generationOwner,track:options.trackGeneration});
	options.installCompatibility({ catalog: context().compatibilityCapabilities, surfaces: { TavernHelper: helper, SillyTavern: sillyTavern }, window: window, currentScript: options.currentScript, post: options.post });
	window.SillyTavern = Object.freeze(sillyTavern);
	window.getContext = sillyTavern.getContext;
	window.errorCatched = function (factory) { return function () { function report(error){window.toastr.error(String(error?.stack||error));throw error;}try { const result=factory.apply(this, arguments);return result && typeof result.then === "function" ? result.then(undefined,report) : result; } catch (error) { return report(error); } }; };
	window.retrieveDisplayedMessage = function (messageId) {
		const nodes = messageId != null && options.retrieveDisplayed ? Array.from(options.retrieveDisplayed(Number(messageId))) : [];
		return window.jQuery ? window.jQuery(nodes) : nodes;
	};
	window.__dshTavernToast = function(level,message,title){try{
                if(!window.document.createElement)return;let root=window.document.getElementById('dsh-script-toasts');
                if(!root){root=window.document.createElement('div');root.id='dsh-script-toasts';root.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;display:grid;gap:8px;max-width:min(460px,calc(100vw - 24px));pointer-events:none';window.document.body.appendChild(root)}
                const item=window.document.createElement('div');item.setAttribute('role',level==='error'?'alert':'status');item.style.cssText='padding:10px 14px;border-radius:8px;background:'+({error:'#70313c',warning:'#705922',success:'#285f50',info:'#303e5a'}[level]||'#303e5a')+';color:white;box-shadow:0 4px 20px #0004;font:13px/1.6 system-ui;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:auto';
                item.textContent=[title,String(message||'')].filter(Boolean).join('：').slice(0,2000);item.onclick=()=>item.remove();root.appendChild(item);while(root.children.length>4)root.firstElementChild.remove();window.setTimeout(()=>item.remove(),level==='error'?12000:5000); }catch(_){}
            };
            window.toastr = Object.fromEntries(['success','info','warning','error'].map(level=>[level,function(message,title){window.__dshTavernToast(level,message,title);return console[level==='error'?'error':level==='warning'?'warn':'info'](message)}]));
	function flushAll(retryCall){return Promise.all([retryCall?chatData.retry(retryCall):chatData.save(),saveExtensionSettings(retryCall)]);}
	function isPersisted(){try{return !settingsPending&&!settingsFailed&&settingsArePersisted()&&chatData.isPersisted()===true;}catch(_){return false;}}
            window.addEventListener('pagehide',()=>{if(!isPersisted())void flushAll().catch(error=>console.error('页面关闭时插件数据尚未保存',error));});
	if(options.token)window.addEventListener('message',event=>{if(event.source===window.parent&&event.data?.token===options.token&&event.data.type==='dsh-tavern-retry-script-storage')void flushAll().catch(error=>console.error('插件数据重试失败',error));});
	// An event epilogue waits for the saves already issued. A save that failed
	// earlier is submitted once more from the current unsaved state; only that
	// attempt can fail the caller, an old failure is never rethrown forever.
	async function settleSettings(retryCall){await settingsTail.catch(function(){});if(settingsFailed)await saveExtensionSettings(retryCall);}
	async function settleChat(retryCall){await chatData.flush().catch(function(){});if(chatData.failed())await (retryCall?chatData.retry(retryCall):chatData.save());}
	return { writeExtensionFields,historyUpdate:chatData.historyUpdate,isPersisted:isPersisted,retry:flushAll,sync: chatData.sync, flushSettings: settleSettings,flush:retryCall=>Promise.all([settleChat(retryCall),settleSettings(retryCall)]) };
}
