		function createTavernChatDataFacade(options) {
			const { copy, request } = options;
			const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
            // CAS storage canonicalizes object key order. Reconciliation keeps
            // plugin-held objects in place, so insertion order cannot mean an
            // unsaved edit: that would freeze ST.chat while Helper reads advance.
            function same(a,b) {
                if(a===b)return true;
                if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
                if(Array.isArray(a)&&a.length!==b.length)return false;
                const keys=Object.keys(a);
                return keys.length===Object.keys(b).length&&keys.every(key=>own(b,key)&&same(a[key],b[key]));
            }
			// Cloneable runtime provenance, not an authorization credential. It must
            // survive the original SP's JSON clones but never reach plugin storage.
            const copyMarker = "__dshTavernChatCopyGeneration";
            const copyEpoch = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                ? crypto.randomUUID() : String(Date.now()) + ":" + Math.random() + ":" + Math.random();
            let copyGeneration = 0, copyConflict = false, markerCollision = false;
            function renewCopy(row) { row.generation = copyEpoch + ":" + (++copyGeneration); set(row.view, copyMarker, row.generation); }
            function staleCopy() {
                const error = new Error("聊天副本建立后来源已变化或缺失，未保存；请重新读取后再操作");
                error.code = "TAVERN_CHAT_COPY_STALE"; return error;
            }
            function checkSource(value) {
                function visit(item) {
                    if (!item || typeof item !== "object") return;
                    for (const key of Object.keys(item)) {
                        if (key === copyMarker) throw new Error("插件数据与聊天临时副本保留字段冲突，未覆盖原数据: " + copyMarker);
                        visit(item[key]);
                    }
                }
                try { for (const message of value.messages || []) visit(message.pluginData); visit(value.chatMetadata); markerCollision = false; }
                catch (error) { markerCollision = true; throw error; }
            }
            const reserved = new Set(["id", "message_id", "message", "mes", "role", "is_user", "is_system", "name", "send_date", "swipe_id", "swipes", "swipes_data", "variables", "pluginData", "original_avatar", "force_avatar", "is_hidden", "extra", "swipes_info"]);
			let chat = [], metadata = {}, rows = [], metadataBase = {}, metadataRevision = 0;
			let binding = "", chatId = "", lifecycleRevision = 0, lastRevision = -1;
			let tail = Promise.resolve(), saving = false, deferred = null, pendingSaves=0, failedSave=false;
            const historyUpdates = new Set();
            function historyUpdate(work) {
                const receipt=Promise.resolve().then(work);historyUpdates.add(receipt);
                receipt.then(()=>historyUpdates.delete(receipt),()=>historyUpdates.delete(receipt));
                return receipt;
            }
			function reportSave(){try{options.onSaveState?.({pending:pendingSaves,failed:failedSave?1:0});}catch(_) {}}
			function keyOf(value) { return JSON.stringify([value.chatId || "", value.branchId || "", Number(value.lifecycleRevision || 0)]); }
			function set(target, key, value) {
				Object.defineProperty(target, key, { value: copy(value), writable: true, configurable: true, enumerable: true });
			}
            // Original SP retains frozen evidence/scope snapshots inside writable
            // chat data. Equal snapshots need no writes; changed readonly branches
            // get detached replacements, keeping the old snapshot and its integrity.
            function detachedView(source, previous) {
                const next=copy(source);
                function integrity(value, prior) {
                    if(!value||!prior||typeof value!=='object'||typeof prior!=='object')return;
                    for(const key of Object.keys(value))if(own(prior,key)){
                        integrity(value[key],prior[key]);
                        const descriptor=Object.getOwnPropertyDescriptor(prior,key);
                        if(descriptor&&'value' in descriptor&&(!descriptor.writable||!descriptor.configurable))Object.defineProperty(value,key,{value:value[key],writable:descriptor.writable,configurable:descriptor.configurable,enumerable:true});
                    }
                    if(Object.isFrozen(prior))Object.freeze(value);
                    else if(Object.isSealed(prior))Object.seal(value);
                    else if(!Object.isExtensible(prior))Object.preventExtensions(value);
                }
                integrity(next,previous);return next;
            }
            function putView(target,key,value){Object.defineProperty(target,key,{value,writable:true,configurable:true,enumerable:true});}
			function reconcile(target, source) {
                const readonly=!Object.isExtensible(target)||Object.keys(target).some(key=>{const d=Object.getOwnPropertyDescriptor(target,key);return !d.configurable||!('value' in d)||!d.writable});
                if(readonly)return same(target,source)?target:detachedView(source,target);
				for (const key of Object.keys(target)) if (!own(source, key)) delete target[key];
				for (const key of Object.keys(source)) {
					const a = own(target, key) ? target[key] : undefined, b = source[key];
					if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
                        const next=reconcile(a,b);if(next!==a)putView(target,key,next);
					} else set(target, key, b);
				}
                if(Array.isArray(target))target.length=source.length;
                return target;
			}
			const opaque = new Set(['id','is_hidden','extra','swipes_info']);
			function pluginData(value, base = {}) {
				const result = {};
                for (const key of opaque) if (own(base, key)) set(result, key, base[key]);
				for (const key of Object.keys(value)) if (!reserved.has(key) && key !== copyMarker) set(result, key, value[key]);
				return result;
			}
			function mergeView(target, base, remote, fields) {
				for (const key of new Set(Object.keys(base).concat(Object.keys(remote)))) {
					if (fields && !fields(key)) continue;
					if (own(target, key) !== own(base, key) || !same(target[key], base[key])) continue;
                    if (own(base, key) === own(remote, key) && same(base[key], remote[key])) continue;
					if (!own(remote, key)) delete target[key];
					else if (target[key] && remote[key] && typeof target[key] === "object" && typeof remote[key] === "object" && Array.isArray(target[key]) === Array.isArray(remote[key])) {
						const next=reconcile(target[key], remote[key]);if(next!==target[key])putView(target,key,next);
					} else set(target, key, remote[key]);
				}
			}
			function coreOf(message) {
				const {pluginData: ignored, ...core} = message;
				core.mes = String(message.message || ""); core.is_user = message.role === "user"; core.is_system = message.role === "system";
				core.variables = message.swipes_data || [];
				return core;
			}
			function identity(core) { return [core.message_id, core.role, core.message, core.swipe_id, core.swipes]; }
            // The full Helper snapshot is already in this frame. Keep an isolated
            // baseline for each cold floor, but only build the writable ST copies
            // for the recent window and batches the extension actually visits.
            const batchSize = 16;
            function materialize(row) {
                if (!row.source) return;
                row.core = coreOf(row.source);
                row.base = row.source.pluginData || {};
                row.view = copy(row.base);
                for (const key of Object.keys(row.core)) set(row.view, key, row.core[key]);
                renewCopy(row);
                delete row.source;
            }
            function pluginDataMatches(view, base) {
                for (const key of Object.keys(base)) {
                    if (opaque.has(key)) continue;
                    if (reserved.has(key) || key === copyMarker || !own(view, key) || !same(view[key], base[key])) return false;
                }
                return Object.keys(view).every(key => reserved.has(key) || key === copyMarker || own(base, key));
            }
            function installHistory(target, history) {
                target.length = 0;
                for (let index = 0; index < history.length; index++) {
                    const row = history[index];
                    if (!row.source) { target.push(row.view); continue; }
                    const read = () => {
                        const start = index - index % batchSize;
                        for (let i = start; i < Math.min(start + batchSize, history.length); i++) {
                            const item = history[i];
                            if (!item.source) continue;
                            materialize(item);
                            const descriptor = Object.getOwnPropertyDescriptor(target, i);
                            if (descriptor?.configurable && descriptor.get === item.read) putView(target, i, item.view);
                            delete item.read;
                        }
                        return row.view;
                    };
                    row.read = read;
                    Object.defineProperty(target, index, {enumerable:true, configurable:true, get:read,
                        set(value) { read(); putView(target, index, value); }});
                }
            }
			function layoutMatches() {
                return chat.length === rows.length && rows.every((row, index) =>
                    row.source ? Object.getOwnPropertyDescriptor(chat, index)?.get === row.read : chat[index] === row.view);
            }
			// An ST extension may swap every message object for an edited copy of the same
			// message: the original SP's boundary commit does `chat.length = 0;
			// chat.push(...copies)` and restores JSON clones when its save fails. A copy
			// that still carries the same identity, body and message versions becomes the
			// live view, so its plugin fields are saved like any other edit and later host
			// refreshes keep reaching the objects the extension now holds. Added, removed,
			// reordered or rewritten messages are still refused. A detached copy must
            // also come from this row's current generation: matching history alone
            // cannot let an old plugin snapshot borrow a newer host CAS baseline.
			function adoptReplacedViews() {
                copyConflict = false;
				if (chat.length !== rows.length) return false;
				const baselineOf = (row, key) => opaque.has(key) && !own(row.core, key) ? row.base : row.core;
				for (let index = 0; index < rows.length; index++) {
					const row = rows[index], next = chat[index];
                    materialize(row);
					if (!next || typeof next !== "object" || Array.isArray(next)) return false;
					for (const key of reserved) { const baseline = baselineOf(row, key); if (!same(own(next, key) ? next[key] : undefined, own(baseline, key) ? baseline[key] : undefined)) return false; }
                    if (!own(next, copyMarker) || next[copyMarker] !== row.generation) { copyConflict = true; return false; }
				}
				for (let index = 0; index < rows.length; index++) {
					const row = rows[index], next = chat[index];
					if (next === row.view) continue;
					for (const key of reserved) { const baseline = baselineOf(row, key); if (!own(baseline, key)) delete next[key]; else if (!own(next, key)) set(next, key, baseline[key]); }
					row.view = next;
				}
				return true;
			}
			function dirty() { return !layoutMatches() || !same(metadata, metadataBase) || rows.some(row => !row.source && !pluginDataMatches(row.view, row.base)); }
			function sync(value, acknowledged) {
				if (!value) return;
				if (saving && !acknowledged) {
					if (!deferred || keyOf(value) !== keyOf(deferred) || Number(value.stateRevision || 0) >= Number(deferred.stateRevision || 0)) deferred = copy(value);
					return;
				}
				const nextBinding = keyOf(value), revision = Number(value.stateRevision || 0);
                if (binding === nextBinding && revision < lastRevision && !acknowledged) return;
                checkSource(value);
				if (binding !== nextBinding) {
					if (binding && dirty()) console.warn("聊天或历史版本已切换，未保存的插件编辑已隔离，请在当前聊天重新操作");
					chat = []; rows = []; metadata = {}; metadataBase = {}; metadataRevision = revision; lastRevision = -1;
					binding = nextBinding;
				}
				chatId = String(value.chatId || ""); lifecycleRevision = Number(value.lifecycleRevision || 0);
				// Do not conceal an unsupported local splice/reorder or marker edit with a host refresh.
                const matches = layoutMatches();
                if (matches && rows.some(row => !row.source && (!own(row.view, copyMarker) || row.view[copyMarker] !== row.generation))) return;
				if (!matches && !adoptReplacedViews()) return;
				const nextRows = (value.messages || []).map(function (message, index, messages) {
					let row = rows[index];
					if (!row || row.source || !same(identity(row.core), identity(message)) && acknowledged?.worldSimulationProjection?.message_id!==message.message_id) {
                        const source = row?.source && same(row.source, message) ? row.source : copy(message);
                        const created = {source, revision};
                        // Legacy collisions still need the original save/dirty checks.
                        if (index >= messages.length - batchSize || Object.keys(source.pluginData || {}).some(key => reserved.has(key) && !opaque.has(key))) materialize(created);
                        return created;
					}
                    const nextCore = coreOf(message), nextBase = message.pluginData || {};
                    const ack = acknowledged && acknowledged.messages.find(item => item.message_id === message.message_id);
                    // An unrelated revision must advance a clean row's CAS proof
                    // without rebuilding it or adopting the user's pending edits.
                    if (!ack && same(row.core, nextCore) && same(row.base, nextBase)
                        && [...opaque].every(key => own(nextCore, key) || (own(row.view, key) === own(nextBase, key) && same(row.view[key], nextBase[key])))) {
                        if (pluginDataMatches(row.view, row.base)) row.revision = revision;
                        return row;
                    }
                    const core = copy(nextCore), remote = copy(nextBase);
                    const previousData = pluginData(row.view, row.base), previousCore = row.core, previousBase = row.base;
					mergeView(row.view, ack ? ack.data : row.base, remote, key => !reserved.has(key));
					mergeView(row.view, row.core, core, key => reserved.has(key));
					for (const key of opaque) if (!own(core, key)) { if (own(remote, key)) set(row.view, key, remote[key]); else delete row.view[key]; }
					row.core = core;
					if (ack || pluginDataMatches(row.view, remote)) { row.base = remote; row.revision = revision; }
                    // An unrelated storage revision is safe if the message baseline
                    // and view are unchanged. Effective refreshes and save acks are not.
                    if (!same(previousBase, row.base) || !same(previousCore, core) || !same(previousData, pluginData(row.view, row.base))) renewCopy(row);
					return row;
				});
				rows = nextRows; installHistory(chat, rows);
				const remoteMetadata = copy(value.chatMetadata || {}), ackMetadata = acknowledged && acknowledged.metadata;
				mergeView(metadata, ackMetadata ? ackMetadata.data : metadataBase, remoteMetadata);
				if (ackMetadata || same(metadata, remoteMetadata)) { metadataBase = remoteMetadata; metadataRevision = revision; }
				lastRevision = revision;
			}
			function snapshot() {
                if (markerCollision) throw new Error("插件数据与聊天临时副本保留字段冲突，未保存");
                if (!layoutMatches() && !adoptReplacedViews()) {
                    if (copyConflict) throw staleCopy();
                    throw new Error("saveChat 不支持新增、删除、替换或重排历史消息");
                }
				const messages = [];
                let worldSimulationProjection;
				for (const row of rows) {
                    if (row.source) continue; // unchanged descriptor and never exposed
                    const changedBody=!same(row.view.mes,row.core.mes)||!same(row.view.message,row.core.message)||!same(row.view.swipes,row.core.swipes);
                    if(changedBody){
                        const desired=row.view.mes!==row.core.mes?row.view.mes:row.view.message,swipe=row.core.swipe_id||0,expected=copy(row.core.swipes);expected[swipe]=desired;
                        if(worldSimulationProjection||row.core.role!=="assistant"||typeof desired!=="string"||!same(row.view.swipes,expected)||![row.core.message,desired].includes(row.view.message)||![row.core.mes,desired].includes(row.view.mes))throw Error("saveChat 不支持任意正文或消息版本修改");
                        worldSimulationProjection={message_id:row.core.message_id,stateRevision:row.revision,message:desired};
                    }
                    if (!own(row.view, copyMarker) || row.view[copyMarker] !== row.generation) throw staleCopy();
					for (const key of reserved) {
						const baseline=opaque.has(key)&&!own(row.core,key)?row.base:row.core;
						if (changedBody && ["mes","message","swipes"].includes(key)) continue;
                        if (own(row.view,key)!==own(baseline,key)||!same(row.view[key],baseline[key])) throw new Error("saveChat 只保存插件数据，不支持修改正文、身份或消息版本: " + key);
					}
					const data = pluginData(row.view, row.base);
					if (!same(data, row.base)) messages.push({ message_id: row.core.message_id, stateRevision: row.revision, data: data });
				}
				const result = { chatId: chatId, lifecycleRevision: lifecycleRevision, messages: messages };
                if(worldSimulationProjection){if(!rows.some(row=>(row.view || row.source.pluginData)?._qrf_world_simulation?.task?.status==="completed"))throw Error("saveChat 只支持原推演联合提交的正文投影");result.worldSimulationProjection=worldSimulationProjection;}
				if (!same(metadata, metadataBase)) result.metadata = { stateRevision: metadataRevision, data: copy(metadata) };
				return result;
			}
			function save(retryRequest = request) {
				const requestedBinding = binding;
				pendingSaves++;reportSave();
				const task = tail.catch(function () {}).then(async function () {
					while(historyUpdates.size)await Promise.all([...historyUpdates]);
					if (binding !== requestedBinding) throw new Error("聊天已切换，已取消旧聊天的排队保存");
					const submitted = snapshot();
					if (!submitted.messages.length && !submitted.metadata && !submitted.worldSimulationProjection) return;
					saving = true;
					try {
						const result = await retryRequest("saveTavernChatData", { request: submitted });
						if (!result || result.updated !== true || !result.context) throw new Error("插件聊天数据未保存");
						sync(result.context, submitted);
					} finally {
						saving = false;
						const pending = deferred; deferred = null; if (pending) sync(pending);
					}
				});
				const tracked=task.then(function(result){pendingSaves--;failedSave=false;reportSave();return result;},function(error){pendingSaves--;failedSave=true;reportSave();throw error;});
				tail = tracked;
				tracked.catch(function (error) { console.error(error); });
				return tracked;
			}
			function updateMetadata(values, reset) {
				if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("聊天元数据必须是对象");
				if (reset) reconcile(metadata, values);
				else for (const key of Object.keys(values)) set(metadata, key, values[key]);
			}
			function reload(options = {}) {
				const requestedBinding=binding;
				const task=tail.catch(function(){}).then(async function(){
					if(binding!==requestedBinding)throw new Error("聊天已切换，已取消旧聊天的重新读取");
					const local=JSON.stringify({chat:chat,metadata:metadata});
					const result=await request("saveTavernChatData",{request:{chatId:chatId,lifecycleRevision:lifecycleRevision,messages:[],reload:true}}),fresh=result?.context;
					if(!fresh||keyOf(fresh)!==binding||binding!==requestedBinding)throw new Error("聊天版本已变化，请重新打开当前脚本");
					if(local!==JSON.stringify({chat:chat,metadata:metadata}))throw new Error("重新读取期间本地编辑发生变化，未丢弃编辑");
					if(dirty()&&options.discardLocalEdits!==true){const error=new Error("当前有未保存的插件编辑；检查 remoteContext 后可用 reloadCurrentChat({discardLocalEdits:true}) 明确重新读取");error.remoteContext=copy(fresh);throw error;}
                    checkSource(fresh);
                    // Truncating ST.chat can remove unread getters. Only exposed
                    // rows have live references to preserve across a reload.
                    const previous = new Map();
                    for (const row of rows) if (!row.source) previous.set(row.core.message_id, row);
					rows=(fresh.messages||[]).map(function(message){const core=copy(coreOf(message)),base=copy(message.pluginData||{}),old=previous.get(core.message_id),view=old&&same(identity(old.core),identity(core))?old.view:{};reconcile(view,Object.assign({},base,core));const row={core:core,view:view,base:base,revision:Number(fresh.stateRevision||0)};renewCopy(row);return row;});
					chat.splice(0,chat.length,...rows.map(row=>row.view));reconcile(metadata,fresh.chatMetadata||{});metadataBase=copy(fresh.chatMetadata||{});metadataRevision=lastRevision=Number(fresh.stateRevision||0);
					copyConflict=false;failedSave=false;reportSave();return copy(fresh);
				});tail=task;task.catch(function(error){console.error(error);});return task;
			}
			sync(options.context());
			function isPersisted(){try{
                if(!binding||binding!==keyOf(options.context())||saving||deferred||pendingSaves||historyUpdates.size||failedSave||copyConflict||markerCollision||dirty())return false;
                return rows.every(row=>row.source || own(row.view,copyMarker)&&row.view[copyMarker]===row.generation&&[...reserved].every(key=>{const base=opaque.has(key)&&!own(row.core,key)?row.base:row.core;return own(row.view,key)===own(base,key)&&same(row.view[key],base[key]);}));
            }catch(_){return false;}}
            // The official updater scans ST.chat backwards. Keep the chosen snapshot
            // stable during an async event without changing the shared plugin rows.
            function chatView() {
                const selected = options.mvuMessage?.();
                if (!Number.isSafeInteger(selected?.baselineId)) return chat;
                const view = chat.slice();
                for (let id = selected.id - 1; id >= 0 && id > (selected.baselineId === selected.id ? -1 : selected.baselineId); id--) {
                    if (view[id]) view[id] = { ...view[id], variables: [] };
                }
                const row = view[selected.baselineId];
                if (row) {
                    const variables = (row.variables || []).slice();
                    variables[selected.baselineSwipe] = copy(selected.baseline);
                    view[selected.baselineId] = { ...row, swipe_id: selected.baselineSwipe, variables };
                }
                return view;
            }
            return { historyUpdate:historyUpdate,isPersisted:isPersisted,sync: sync, save: () => save(), retry: retryRequest => save(retryRequest), reload: reload, flush:()=>tail, failed:()=>failedSave, updateMetadata: updateMetadata, chat: chatView, metadata: () => metadata };
		}
