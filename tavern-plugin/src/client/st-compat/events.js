function createTavernHelperEventBus(options) {
	const { currentScript, withScript, reportSubscriptions, post } = options;
	const listeners = Object.create(null);
            // Event names follow Tavern Helper 4.9.5; uppercase aliases remain accepted by the native host.
            const types = Object.freeze({"APP_READY":"app_ready","EXTRAS_CONNECTED":"extras_connected","MESSAGE_SWIPED":"message_swiped","MESSAGE_SENT":"message_sent","MESSAGE_RECEIVED":"message_received","MESSAGE_EDITED":"message_edited","MESSAGE_DELETED":"message_deleted","MESSAGE_UPDATED":"message_updated","MESSAGE_FILE_EMBEDDED":"message_file_embedded","MESSAGE_REASONING_EDITED":"message_reasoning_edited","MESSAGE_REASONING_DELETED":"message_reasoning_deleted","MESSAGE_SWIPE_DELETED":"message_swipe_deleted","MORE_MESSAGES_LOADED":"more_messages_loaded","IMPERSONATE_READY":"impersonate_ready","CHAT_CHANGED":"chat_id_changed","GENERATION_AFTER_COMMANDS":"GENERATION_AFTER_COMMANDS","GENERATION_STARTED":"generation_started","GENERATION_STOPPED":"generation_stopped","GENERATION_ENDED":"generation_ended","SD_PROMPT_PROCESSING":"sd_prompt_processing","EXTENSIONS_FIRST_LOAD":"extensions_first_load","EXTENSION_SETTINGS_LOADED":"extension_settings_loaded","SETTINGS_LOADED":"settings_loaded","SETTINGS_UPDATED":"settings_updated","MOVABLE_PANELS_RESET":"movable_panels_reset","SETTINGS_LOADED_BEFORE":"settings_loaded_before","SETTINGS_LOADED_AFTER":"settings_loaded_after","CHATCOMPLETION_SOURCE_CHANGED":"chatcompletion_source_changed","CHATCOMPLETION_MODEL_CHANGED":"chatcompletion_model_changed","OAI_PRESET_CHANGED_BEFORE":"oai_preset_changed_before","OAI_PRESET_CHANGED_AFTER":"oai_preset_changed_after","OAI_PRESET_EXPORT_READY":"oai_preset_export_ready","OAI_PRESET_IMPORT_READY":"oai_preset_import_ready","WORLDINFO_SETTINGS_UPDATED":"worldinfo_settings_updated","WORLDINFO_UPDATED":"worldinfo_updated","CHARACTER_EDITOR_OPENED":"character_editor_opened","CHARACTER_EDITED":"character_edited","CHARACTER_PAGE_LOADED":"character_page_loaded","USER_MESSAGE_RENDERED":"user_message_rendered","CHARACTER_MESSAGE_RENDERED":"character_message_rendered","FORCE_SET_BACKGROUND":"force_set_background","CHAT_DELETED":"chat_deleted","CHAT_CREATED":"chat_created","GENERATE_BEFORE_COMBINE_PROMPTS":"generate_before_combine_prompts","GENERATE_AFTER_COMBINE_PROMPTS":"generate_after_combine_prompts","GENERATE_AFTER_DATA":"generate_after_data","WORLD_INFO_ACTIVATED":"world_info_activated","TEXT_COMPLETION_SETTINGS_READY":"text_completion_settings_ready","CHAT_COMPLETION_SETTINGS_READY":"chat_completion_settings_ready","CHAT_COMPLETION_PROMPT_READY":"chat_completion_prompt_ready","CHARACTER_FIRST_MESSAGE_SELECTED":"character_first_message_selected","CHARACTER_DELETED":"characterDeleted","CHARACTER_DUPLICATED":"character_duplicated","CHARACTER_RENAMED":"character_renamed","CHARACTER_RENAMED_IN_PAST_CHAT":"character_renamed_in_past_chat","SMOOTH_STREAM_TOKEN_RECEIVED":"stream_token_received","STREAM_TOKEN_RECEIVED":"stream_token_received","STREAM_REASONING_DONE":"stream_reasoning_done","FILE_ATTACHMENT_DELETED":"file_attachment_deleted","WORLDINFO_FORCE_ACTIVATE":"worldinfo_force_activate","OPEN_CHARACTER_LIBRARY":"open_character_library","ONLINE_STATUS_CHANGED":"online_status_changed","IMAGE_SWIPED":"image_swiped","CONNECTION_PROFILE_LOADED":"connection_profile_loaded","CONNECTION_PROFILE_CREATED":"connection_profile_created","CONNECTION_PROFILE_DELETED":"connection_profile_deleted","CONNECTION_PROFILE_UPDATED":"connection_profile_updated","TOOL_CALLS_PERFORMED":"tool_calls_performed","TOOL_CALLS_RENDERED":"tool_calls_rendered","CHARACTER_MANAGEMENT_DROPDOWN":"charManagementDropdown","SECRET_WRITTEN":"secret_written","SECRET_DELETED":"secret_deleted","SECRET_ROTATED":"secret_rotated","SECRET_EDITED":"secret_edited","PRESET_CHANGED":"preset_changed","PRESET_DELETED":"preset_deleted","PRESET_RENAMED":"preset_renamed","PRESET_RENAMED_BEFORE":"preset_renamed_before","MAIN_API_CHANGED":"main_api_changed","WORLDINFO_ENTRIES_LOADED":"worldinfo_entries_loaded","WORLDINFO_SCAN_DONE":"worldinfo_scan_done","MEDIA_ATTACHMENT_DELETED":"media_attachment_deleted"});
            const aliases = Object.fromEntries(Object.entries(types).map(([key,value]) => [value,key]));
            function eventName(name) { return aliases[String(name)] || String(name); }
	function removeEventEntry(name, entry) {
		if (listeners[name]) listeners[name].delete(entry);
		reportSubscriptions();
	}
	function listen(name, handler, position, once, acceptHostEvent) {
		name = eventName(name);
		if (typeof handler !== "function") throw new TypeError("事件监听器必须是函数");
		let items = listeners[name] || (listeners[name] = new Set());
		let entry = Array.from(items).find(function (item) { return item.scriptId === currentScript().id && item.handler === handler; });
		if (!entry) entry = { scriptId: currentScript().id, handler: handler, once: once === true, acceptHostEvent };
		if (position) items.delete(entry);
		if (position === "first") listeners[name] = new Set([entry].concat(Array.from(items)));
		else items.add(entry);
		reportSubscriptions();
		return { stop: function () { removeEventEntry(name, entry); } };
	}
            function normalizeEventPayload(name,args){
                if(name!=="CHAT_COMPLETION_PROMPT_READY"||!args?.[0]||typeof args[0]!=="object")return;
                const payload=args[0];if(!Array.isArray(payload.chat)&&Array.isArray(payload.prompt))payload.chat=payload.prompt;
                if(!Array.isArray(payload.chat))return;
                // Old DSH scripts used prompt; ST uses chat. Keep the same mutable
                // array even when either spelling is replaced by a listener.
                Object.defineProperty(payload,"prompt",{configurable:true,enumerable:true,get(){return this.chat},set(value){this.chat=value}});
                if(typeof args[1]==='boolean'||payload.dryRun===undefined)payload.dryRun=args[1]===true;
            }
	async function invokeEventEntry(name, entry, args, hostEventId) {
		if (!listeners[name] || !listeners[name].has(entry)) return;
		if (entry.acceptHostEvent && (!hostEventId || !entry.acceptHostEvent(hostEventId))) return;
		// Remove before calling so recursive emits cannot invoke a once-listener twice.
		if (entry.once) removeEventEntry(name, entry);
		const pending = withScript(entry.scriptId, function () { return entry.handler.apply(null, args); }, hostEventId);
                return name === "mag_variable_initialized" && options.initializationTiming
                    ? await options.initializationTiming.wait("variable-initialized", pending, entry.scriptId) : await pending;
	}
	async function emitLocal(name, args) {
		const items = Array.from(listeners[name] || []);
		for (const entry of items) await invokeEventEntry(name, entry, args);
	}
	async function eventEmit(name) {
		name = eventName(name);
		const args = Array.prototype.slice.call(arguments, 1);
                normalizeEventPayload(name,args);
		// mvu_zod gates validation details on the official panel's checkbox.
		// Our executor has no visible panel: capture those errors for the receipt
		// without changing stored settings, commands, or validation behavior.
		let notification, previous;
		if (name === "mag_command_parsed_for_zod") {
			try {
				notification = options.document && options.document.getElementById("mvu_notification_error");
				if (notification) { previous = notification.checked; notification.checked = true; }
			} catch (_) { notification = null; }
		}
		try { await emitLocal(name, args); }
		finally { try { if (notification) notification.checked = previous; } catch (_) {} }
		if (options.relay) {
			const result = await options.relay(name, args);
			// MVU listeners edit the supplied objects in place. Keep the caller's
			// references (including nested objects) when another frame replies.
			function reconcile(target, value) {
				if (!target || !value || typeof target !== 'object' || typeof value !== 'object') return value;
				if (Array.isArray(target) !== Array.isArray(value)) return value;
				for (const key of Object.keys(target)) if (!Object.hasOwn(value, key) && typeof target[key] !== 'function') delete target[key];
				for (const key of Object.keys(value)) Object.defineProperty(target, key, {value: reconcile(target[key], value[key]), enumerable: true, configurable: true, writable: true});
				if (Array.isArray(target)) target.length = value.length;
				return target;
			}
			if (Array.isArray(result?.args)) for (let index = 0; index < args.length; index++) reconcile(args[index], result.args[index]);
		}
	}
	async function emitHostEvent(eventId, name, args, excludedScriptIds = [], onlyScriptIds = null) {
		name = eventName(name);
                normalizeEventPayload(name,args);
		const items = listeners[name] ? Array.from(listeners[name]) : [];
		for (const entry of items) {
                    if(excludedScriptIds.includes(entry.scriptId)||(Array.isArray(onlyScriptIds)&&!onlyScriptIds.includes(entry.scriptId)))continue;
			post({ type: "dsh-tavern-helper-event-progress", eventId: eventId, scriptId: entry.scriptId, phase: "started" });
			try { await invokeEventEntry(name, entry, args, eventId); }
			catch (error) {
				if (error && typeof error === "object") error.dshTavernScriptId = entry.scriptId;
				post({ type: "dsh-tavern-helper-event-progress", eventId: eventId, scriptId: entry.scriptId, phase: "failed" });
				throw error;
			}
			post({ type: "dsh-tavern-helper-event-progress", eventId: eventId, scriptId: entry.scriptId, phase: "completed" });
		}
	}
	function off(name, handler) {
		name = eventName(name);
		if (listeners[name]) for (const entry of Array.from(listeners[name])) if (entry.handler === handler && entry.scriptId === currentScript().id) listeners[name].delete(entry);
		reportSubscriptions();
	}
            function clear(predicate) {
                const owner = currentScript().id;
                for (const [name, items] of Object.entries(listeners)) {
                    for (const entry of Array.from(items)) if (entry.scriptId === owner && predicate(name,entry)) items.delete(entry);
                    if (!items.size) delete listeners[name];
                }
                reportSubscriptions();
            }
            return Object.freeze({
                types: types,
                clearEvent: name => clear(event => event === eventName(name)),
                clearListener: handler => clear((_event,entry) => entry.handler === handler),
                clearAll: () => clear(() => true),
                listenHost: (name, handler, accept) => listen(name, handler, null, false, accept),
                listen: listen, off: off, emit: eventEmit, emitHost: emitHostEvent,
                hasLocal: name => Boolean(listeners[eventName(name)]?.size),
                emitLocal: name => emitLocal(eventName(name), []),
		names: function () { return Object.keys(listeners).filter(function (name) { return listeners[name] && listeners[name].size > 0; }); },
		subscriptionsFor: function (scriptId) { return Object.keys(listeners).filter(function (name) { return listeners[name] && Array.from(listeners[name]).some(function (entry) { return entry.scriptId === scriptId; }); }); }
	});
}
