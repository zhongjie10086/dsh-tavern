window.__ModuleLoader__.load({
	id: "dsh-tavern-plugin",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
			Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
			let React = require("react");
			let DshUi = require("@deepseek-ai/dsh-client-ui-primitives");
			let ReactDom = require("react-dom");

        // @include modules/assistant-visibility.js
        installTavernAssistantVisibilityPatch(require);

		// @include modules/reading-controls.js
		// @include script-navigation.js
		// @include modules/reading-reference.js
		// @include modules/story-speech.js
		// @include stylesheet.js
		if (typeof document !== "undefined") installTavernStylesheet(document, __TAVERN_BUNDLED_CSS__);


		function TavernPlainText(props) {
			return React.createElement("span", { className: "dsh-tavern-plain-text", style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, String(props.text || ""));
		}

		function isPlayMode(mode) {
			return mode === "story" || mode === "script";
		}
		function groupOfMode(mode) {
			return isPlayMode(mode || "story") ? "play" : "card";
		}
		function playModeOfCard(card) {
			return card && card.script ? "script" : "story";
		}
		function modeLabel(mode) {
			return mode === "script" ? "剧本" : mode === "card" ? "卡片" : "故事";
		}

		function ascii(bytes, off, len) {
			let s = "";
			for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[off + i]);
			return s;
		}

		function bytesToBase64(bytes) {
			let binary = "";
			for (let offset = 0; offset < bytes.length; offset += 32768) {
				binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + 32768)));
			}
			return btoa(binary);
		}

		// @include modules/card-archive-stage.js
		// @include modules/card-archive-ui.js
		// @include interaction-diagnostics.js
		const tavernInteractionDiagnostics = createInteractionDiagnostics(window);

		// @include text-resource-file.js

		function parseCardFile(file) {
			const name = String(file.name || "");
			if (name.toLowerCase().endsWith(".json")) {
				return file.text().then(function (text) { return { kind: "text", name: name, text: text }; });
			}
			return file.arrayBuffer().then(function (buf) {
				const bytes = new Uint8Array(buf);
				if (bytes.length <= 8 || ascii(bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") {
					throw new Error("无法识别的角色卡文件（需要 PNG 或 JSON）");
				}
				let off = 8;
				while (off + 8 <= bytes.length) {
					const len = (((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3])) >>> 0;
					const type = ascii(bytes, off + 4, 4);
					if (type === "tEXt" && off + 8 + len <= bytes.length) {
						const dataOff = off + 8;
						let nul = -1;
						for (let i = 0; i < len; i++) {
							if (bytes[dataOff + i] === 0) { nul = i; break; }
						}
						if (nul >= 0) {
							const keyword = ascii(bytes, dataOff, nul);
							const value = ascii(bytes, dataOff + nul + 1, len - nul - 1);
							if (keyword === "chara" || keyword === "ccv3") return { kind: "png", name: name, b64: value, fileB64: bytesToBase64(bytes) };
						}
					}
					if (type === "IEND") break;
					off += 12 + len;
				}
				throw new Error("PNG 中未找到角色卡数据（chara/ccv3 文本块）");
			});
		}

		function MobileCardImportButton(props) {
			const askConfirm = useTavernConfirm('mobile-card-import');
			const [catalog, setCatalog] = React.useState(null);
			const [open, setOpen] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			function load() {
				return rpcWithTimeout("listMobileCardImports", {}).then(function (result) { setCatalog(result); return result; }, function () { setCatalog({ available: false, files: [] }); return { available: false, files: [] }; });
			}
			React.useEffect(function () { load(); }, []);
			async function activate() {
				const current = catalog || await load();
				if (current.available) { setOpen(true); load(); }
				else if (props.inputRef.current) props.inputRef.current.click();
			}
			async function importFile(file) {
				setBusy(true); setError("");
				try { const choice=await askConfirm('导入「'+file.name+'」',{resourceImport:true});if(!choice)return;const result = await rpc("importMobileCard", { id: file.id,...choice }); await props.onImported(result.card); setOpen(false); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			const h = React.createElement;
			return h(React.Fragment, null,
				h("button", { className: "dsh-tavern-btn", disabled: props.disabled || busy, onClick: activate }, "导入人物卡"),
				open ? h(TavernPickerDialog, { label: "从手机下载目录导入人物卡", busy, onClose: () => setOpen(false) }, h("div", { className: "dsh-tavern-mobile-import-shell" }, h("div", { className: "dsh-tavern-mobile-import-panel" },
					h("div", { className: "dsh-tavern-mobile-import-title" }, "从手机下载目录导入"),
					h("div", { className: "dsh-tavern-question-sub" }, "把 PNG 或 JSON 人物卡放进手机 Download，回到这里点选。"),
					error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, error) : null,
					h("div", { className: "dsh-tavern-mobile-import-list" }, catalog && catalog.files.length ? catalog.files.map(function (file) { return h("button", { key: file.id, className: "dsh-tavern-mobile-import-file", disabled: busy, onClick: function () { importFile(file); } }, h("b", null, file.name), h("span", null, file.directory + " · " + Math.ceil(file.size / 1024) + " KB")); }) : h("div", { className: "dsh-tavern-empty" }, catalog && catalog.storageAccessible === false ? "DSHA 无法读取下载目录。请在系统设置中允许 DSHA ‘访问所有文件’，然后点刷新；也可尝试系统文件选择器。" : "下载目录里还没有 PNG/JSON 人物卡。")),
					h("div", { className: "dsh-tavern-library-head-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: load }, "刷新"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setOpen(false); if (props.inputRef.current) props.inputRef.current.click(); } }, "使用系统文件选择器"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setOpen(false); } }, "关闭"))
				))) : null
			);
		}

		// @include modules/runtime-generation-monitor.js
		// @include modules/sp-companion.js
		// @include modules/sp-advanced.js
		// @include modules/script-generation-bridge.js
        // @include modules/sp-host-generation.js
// @include modules/script-storage-bridge.js
// @include modules/script-file-bridge.js
// @include st-compat/modules.cjs
// @include st-compat/esm.js
// @include st-compat/dom.js
// @include st-compat/whitebox.js
// @include modules/slash-syntax.cjs
// @include modules/helper-slash.js
        // @include modules/database-provider-router.js
        // @include modules/sp-authority-bridge.js
        // @include modules/extension-host.js
        // @include modules/cocktail-chat.js
        // @include modules/github-extension-host.js
        // @include modules/script-database-bridge.js
        // @include modules/sql-code-loader.js
// @include modules/script-manager.js
// @include modules/import-feedback.js
// @include modules/script-library-bridge.js
// @include modules/helper-audio-bridge.js
// @include modules/helper-audio-player.js
// @include modules/helper-preset-library.js
        // @include modules/helper-native-presets.js
// @include modules/extension-manager.js
// @include modules/sp-fill-workbench.js
// @include modules/preference-storage.js
// @include modules/usability-settings.js
// @include modules/sidebar-shortcuts.js
// @include modules/settings-bundle-ui.js
// @include modules/play-management.js
        // @include modules/persona-manager.js
        // @include modules/session-health.js
// @include modules/tool-workbench.js
        // @include modules/play-settings.js
// @include modules/helper-worldbook-library.js
// @include modules/worldbook-transfer.cjs
// @include modules/helper-utilities.js
        // @include modules/window-mirror.js
// @include modules/script-window.js
// @include modules/template-worker-bridge.js
        // @include modules/prompt-template-panel.js
// @include modules/st-migration.js
		// @include modules/legacy-menus.js
        // @include modules/floating-workspace.js

		function reloadTavernClient() {
			if (document.getElementById("dsh-tavern-runtime-update")) return;
			// A generation change can arrive while any host/plugin editor owns a draft.
			// Refresh only on an explicit click; DOM heuristics cannot see hidden drafts.
			const notice = document.createElement("div"), text = document.createElement("span"), button = document.createElement("button");
			notice.id = "dsh-tavern-runtime-update"; notice.setAttribute("role", "status");
			notice.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:10000;display:flex;flex-wrap:wrap;align-items:center;gap:12px;max-width:calc(100vw - 32px);padding:12px 16px;border:1px solid #bf8f59;border-radius:12px;background:var(--dsw-alias-background-primary,#fff);color:var(--dsw-alias-label-primary,#222);box-shadow:0 3px 16px #0002";
			text.textContent = "酒馆已更新。请先保存编辑内容，再刷新页面。";
			button.type = "button"; button.className = "dsh-tavern-btn"; button.textContent = "已保存，刷新页面";
			button.onclick = function () {
				button.disabled = true;
				const script = Array.from(document.scripts || []).find(item => String(item?.src || "").includes("/plugins/dsh-tavern-plugin/client.js"));
				const warm = script?.src ? fetch(script.src, { cache: "reload" }).catch(function () {}) : Promise.resolve();
				return warm.then(function () { button.disabled = false; window.location.reload(); });
			};
			notice.append(text, button); document.body.appendChild(notice);
		}

		const tavernRuntimeGenerationMonitor = createTavernRuntimeGenerationMonitor({
			load: function () {
				return fetch("/api/dsh-tavern/runtime-generation", { cache: "no-store" }).then(readTavernJsonResponse);
			},
			refresh: reloadTavernClient
		});

		async function readTavernJsonResponse(response) {
			function failure(message, retryable) {
				const error = new Error(message);
				error.status = response.status;
				error.retryable = retryable;
				return error;
			}
			if (response.status === 401) throw failure("连接认证已失效，请通过服务启动时提供的地址重新打开页面", false);
			if (response.status === 403) throw failure("请求被拒绝，请检查访问地址和权限", false);
			if (!response.ok) throw failure("服务请求失败（HTTP " + response.status + "），请稍后重试", [404, 408, 429, 502, 503, 504].includes(response.status));
			const body = await response.text();
			if (!body.trim()) throw failure("服务返回空响应，可能仍在启动或重启，请稍后重试", true);
			try { return JSON.parse(body); }
			catch (_error) { throw failure("服务返回非 JSON 或不完整的响应，请稍后重试", true); }
		}

		const pagePerformance = { observedMs: 0, longTaskCount: 0, longTaskTotalMs: 0, longTaskMaxMs: 0, slowRpcCount: 0, slowRpcMaxMs: 0, longTaskSupported: false };
		const pagePerformanceStarted = Date.now();
		let performanceReportAt = 0;
		if (typeof window !== "undefined" && typeof PerformanceObserver !== "undefined") {
			try {
				if (window.__dshTavernPerformanceObserver) window.__dshTavernPerformanceObserver.disconnect();
				if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
					const observer = new PerformanceObserver(function (list) {
						for (const entry of list.getEntries()) {
							if (entry.duration < 100) continue;
							pagePerformance.longTaskCount++;
							pagePerformance.longTaskTotalMs += Math.round(entry.duration);
							pagePerformance.longTaskMaxMs = Math.max(pagePerformance.longTaskMaxMs, Math.round(entry.duration));
						}
					});
					observer.observe({ type: "longtask" });
					window.__dshTavernPerformanceObserver = observer;
					pagePerformance.longTaskSupported = true;
				}
			} catch (_) {}
		}

		function rpc(method, args, sessionId, requestOptions) {
			const started = Date.now();
			const payload = Object.assign({}, args || {});
			if (started - performanceReportAt >= 60000 || /diagnostic|export/i.test(method)) {
				pagePerformance.observedMs = started - pagePerformanceStarted;
				payload._performance = Object.assign({}, pagePerformance);
				performanceReportAt = started;
			}
			if (sessionId) payload.sessionId = sessionId;
			const request = {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload)
			};
			if (requestOptions && requestOptions.signal) request.signal = requestOptions.signal;
			if (requestOptions && requestOptions.keepalive === true) request.keepalive = true;
			if (method === "generateSceneImage") recordImageInteraction(payload.sessionId, payload.turn, payload.requestId, "sent");
			return fetch("/api/dsh-tavern/" + method, request).then(readTavernJsonResponse).then(function (result) {
				tavernRuntimeGenerationMonitor.observe(result && result.runtimeGeneration);
				if (!result || !result.ok) throw new Error(result && result.error ? result.error : "操作失败");
				return result;
			}).catch(function (error) {
				if (method === "generateSceneImage") recordImageInteraction(payload.sessionId, payload.turn, payload.requestId, "failed", "rpc-error");
				throw error;
			}).finally(function () {
				const elapsed = Date.now() - started;
				if (elapsed >= 1000) { pagePerformance.slowRpcCount++; pagePerformance.slowRpcMaxMs = Math.max(pagePerformance.slowRpcMaxMs, elapsed); }
			});
		}

		function recordImageInteraction(sessionId, turn, requestId, stage, reason) {
			void rpc("recordSceneImageInteraction", { turn: turn, requestId: requestId, stage: stage, reason: reason }, sessionId).catch(function () {});
		}

		function rpcWithTimeout(method, args, sessionId) {
			const controller = new AbortController();
			const timer = window.setTimeout(function () { controller.abort(); }, 15000);
			return rpc(method, args, sessionId, { signal: controller.signal }).catch(function (error) {
				if (controller.signal.aborted) throw new Error("读取超时，请重新读取");
				throw error;
			}).finally(function () { window.clearTimeout(timer); });
		}

		function worldBookCatalogDiagnostic(result) {
			const diagnostics = result && Array.isArray(result.diagnostics) ? result.diagnostics : [];
			if (!diagnostics.length) return "";
			return "已跳过 " + diagnostics.length + " 个损坏资源：\n" + diagnostics.map(function (item) { return String(item.path || "未知资源") + "：" + String(item.message || "无法读取"); }).join("\n");
		}

		function notifyTavernDataChanged(kinds, source) {
			const changedKinds = Array.isArray(kinds) ? kinds.filter(Boolean) : [];
			window.dispatchEvent(new CustomEvent("dsh-tavern-data-changed", { detail: { kinds: changedKinds, source: String(source || "") } }));
		}

		function tavernDataChangeAffects(event, kinds, owner) {
			const detail = event && event.detail && typeof event.detail === "object" ? event.detail : null;
			if (!detail || !Array.isArray(detail.kinds) || detail.kinds.length === 0) return true;
			if (owner && detail.source === owner) return false;
			const expected = Array.isArray(kinds) ? kinds : [];
			return detail.kinds.indexOf("*") >= 0 || expected.some(function (kind) { return detail.kinds.indexOf(kind) >= 0; });
		}

		// @include modules/library-refresh.js

		function openPlayChatDebugWorkspace(sourceSessionId, turn) {
			return new Promise(function (resolve, reject) {
				let settled = false;
				const timer = window.setTimeout(function () {
					if (settled) return;
					settled = true;
					reject(new Error("创作工作台没有响应，请重试"));
				}, 15000);
				function finish(callback, value) {
					if (settled) return;
					settled = true;
					window.clearTimeout(timer);
					callback(value);
				}
				window.dispatchEvent(new CustomEvent("dsh-tavern-debug-play-chat", { detail: {
					sourceSessionId: sourceSessionId,
					turn: Number(turn),
					resolve: function (value) { finish(resolve, value); },
					reject: function (error) { finish(reject, error); }
				} }));
			});
		}

		// @include modules/live-tavern-view.js
		// @include modules/helper-context-delta.js

		function isMissingTavernCardError(value) {
			return /^人物卡不存在:\s*/.test(String(value && value.message || value || ""));
		}

		const liveTavernView = createLiveTavernViewModule({
			loadTimeoutMs: 10000,
			timeoutRetryDelayMs: 5000,
			load: function (sessionId, request) { return rpc("getSession", {ifVersion:request?.ifVersion,viewProtocol:request?.viewProtocol}, sessionId, request); },
			shouldPoll: function (view) { return !!(view?.activity?.busy || view?.playTools?.review?.status === 'running'); },
			pollWhileBusy: false,
			isTerminalError: isMissingTavernCardError
		});
		function coordinationView(result, sessionId) {
			const sync = result && result.sync ? result.sync : (result || {});
			const tasks = sync.tasks && typeof sync.tasks === "object" ? sync.tasks : {};
			const background = tasks.background || null;
			return {
				runtimeGeneration: String(sync.runtimeGeneration || ""),
				liveSession: sync.liveSession === true,
				requestMode: sync.requestMode === "sillytavern" ? "sillytavern" : "dsh",
				cardPath: String(sync.cardPath || ""),
				cardName: String(sync.cardName || ""),
				activity: background ? { phase: background.status === "queued" ? "pending" : (background.status === "succeeded" ? "idle" : background.status), busy: background.busy === true, role: background.kind, operationId: background.operationId, updatedAt: background.updatedAt } : (sync.activity || null),
				task: tasks.candidate || sync.task || null,
				tasks: tasks,
				mailboxVersion: Number(sync.mailboxVersion) || 0,
				projectionRevision: Number(sync.projectionRevision) || 0
			};
		}

		let tavernSessionSignals;

		function createTavernCoordinationEventModule(options) {
			if (!options || typeof options.connect !== "function") throw new Error("Tavern Coordination Event 缺少 SSE adapter");
			const records = new Map();
			function initialState() { return { phase: "connecting", view: null, error: "", updatedAt: 0 }; }
			const emptyState = Object.freeze(initialState());
			function recordFor(sessionId) {
				const id = String(sessionId || "");
				if (!records.has(id)) {
					const inactive = [...records.values()].filter(record => !record.listeners.size);
					while (inactive.length >= 4) { const old = inactive.shift(); records.delete(old.id); old.state = emptyState; options.onRelease?.(old.id); }
					records.set(id, { id: id, state: initialState(), listeners: new Set(), connection: null });
				}
				return records.get(id);
			}
			function publish(record, state) {
				if (records.get(record.id) !== record) return;
				record.state = state;
				record.listeners.forEach(function (listener) { listener(state); });
			}
			function disconnect(record) {
				if (record.connection && typeof record.connection.close === "function") record.connection.close();
				record.connection = null;
			}
			function connect(record) {
				if (record.listeners.size === 0 || record.connection !== null) return;
				record.connection = options.connect(record.id, {
					message: function (view) {
						if (records.get(record.id) !== record) return;
						publish(record, { phase: "ready", view: view || null, error: "", updatedAt: Date.now() });
						if (typeof options.onView === "function") options.onView(record.id, view || null);
					},
					error: function (error) {
						publish(record, { phase: "retrying", view: record.state.view, error: String(error && error.message || ""), updatedAt: record.state.updatedAt });
					}
				});
				// Session Signals are lossy wake-ups, not state. Always establish the
				// coordination view from its authoritative source after (re)connecting.
				if (record.connection && typeof record.connection.refresh === "function") void record.connection.refresh();
			}
			function invalidate(sessionId) {
				const targets = sessionId === undefined || sessionId === null || sessionId === "" ? Array.from(records.values()) : [records.get(String(sessionId))].filter(Boolean);
				targets.forEach(function (record) {
					if (record.connection && typeof record.connection.refresh === "function") {
						void record.connection.refresh();
						return;
					}
					disconnect(record);
					if (record.listeners.size > 0) {
						publish(record, { phase: "connecting", view: record.state.view, error: "", updatedAt: record.state.updatedAt });
						connect(record);
					}
				});
			}
			return {
				getSnapshot: function (sessionId) { return records.get(String(sessionId || ''))?.state || emptyState; },
				setView: function (sessionId, view) {
					const record = recordFor(sessionId);
					publish(record, { phase: "ready", view: view || null, error: "", updatedAt: Date.now() });
				},
				subscribe: function (sessionId, listener) {
					const record = recordFor(sessionId);
					record.listeners.add(listener);
					listener(record.state);
					connect(record);
					return function () {
						record.listeners.delete(listener);
						if (record.listeners.size === 0 && records.get(record.id) === record) {
							disconnect(record); record.state = emptyState; records.delete(record.id); options.onRelease?.(record.id);
						}
					};
				},
				invalidate: invalidate
			};
		}

		const coordinatedCardPaths = new Map();
		const tavernCoordination = createTavernCoordinationEventModule({
			onRelease: function (sessionId) { coordinatedCardPaths.delete(sessionId); },
			onView: function (sessionId, view) {
				liveTavernView.invalidate(sessionId);
				const cardPath = String(view && view.cardPath || "");
				const observed = coordinatedCardPaths.has(sessionId);
				const previous = observed ? coordinatedCardPaths.get(sessionId) : cardPath;
				coordinatedCardPaths.set(sessionId, cardPath);
				if (observed && previous === "" && cardPath !== "") notifyTavernDataChanged(["cards", "sessions"], "coordination");
			},
			connect: function (sessionId, handlers) {
				let active = true;
				let loading = false;
				let reloadRequested = false;
				async function load() {
					if (!active) return;
					if (loading) { reloadRequested = true; return; }
					loading = true;
					try {
						const result = await rpc("syncSession", { kind: "candidate" }, sessionId);
						if (active) handlers.message(coordinationView(result, sessionId));
					} catch (error) {
						if (active) handlers.error(error);
					} finally {
						loading = false;
						if (active && reloadRequested) { reloadRequested = false; void load(); }
					}
				}
				const stopNotice = tavernSessionSignals.subscribe(sessionId, "runtime-notice", function () { liveTavernView.invalidate(sessionId); });
				const stop = tavernSessionSignals.subscribe(sessionId, "tavern-state", function (signal) {
					if (signal && signal.snapshot) {
						handlers.message(coordinationView(signal.snapshot, sessionId));
						return;
					}
					void load();
				}, handlers.error, function () {
					void load();
				});
				return { close: function () { active = false; stop(); stopNotice(); }, refresh: load };
			}
		});

		function describeTavernActivity(value) {
			const activity = value && typeof value === "object" ? value : {};
			const busy = activity.busy === true;
			const role = String(activity.role || "");
			let label = "生成候选项";
			let blockReason = "";
			if (busy && role === "candidate") { label = "生成中…"; blockReason = "正在生成候选项，请稍候…"; }
			else if (busy) { label = "后台结算中…"; blockReason = "后台结算中，请稍候…"; }
			return { phase: String(activity.phase || "idle"), busy: busy, role: role, label: label, blockReason: blockReason };
		}

		// @include modules/stored-message-history.js
        // @include modules/history-viewport.js

		function useLiveTavernView(sessionId, revision) {
			const [state, setState] = React.useState(function () { return liveTavernView.getSnapshot(sessionId); });
			React.useEffect(function () { return liveTavernView.subscribe(sessionId, setState); }, [sessionId]);
			React.useEffect(function () { liveTavernView.invalidate(sessionId); }, [sessionId, revision]);
			return state;
		}

		function useTavernCoordination(sessionId, revision) {
			const [state, setState] = React.useState(function () { return tavernCoordination.getSnapshot(sessionId); });
			React.useEffect(function () { return tavernCoordination.subscribe(sessionId, setState); }, [sessionId]);
			React.useEffect(function () { tavernCoordination.invalidate(sessionId); }, [sessionId, revision]);
			return state;
		}

		function createPlayWorkspaceResolver(options) {
			for (const method of ["currentWorkspaceId", "resourceRoot", "createWorkspace"]) {
				if (!options || typeof options[method] !== "function") throw new Error("Play Workspace Resolver 缺少 " + method + " adapter");
			}
			let fallbackPromise = null;
			return async function () {
				const currentWorkspaceId = String(options.currentWorkspaceId() || "");
				if (currentWorkspaceId) return currentWorkspaceId;
				if (!fallbackPromise) {
					fallbackPromise = (async function () {
						const root = await options.resourceRoot();
						const created = await options.createWorkspace({ path: root.path });
						if (!created || !created.workspaceId) throw new Error("无法创建 DSH Tavern Workspace");
						return created.workspaceId;
					})();
					fallbackPromise.catch(function () { fallbackPromise = null; });
				}
				return fallbackPromise;
			};
		}

		// @include host-navigation.js

		function createSessionListRecoveryModule(options) {
			for (const method of ["summary", "binding", "refresh", "open"]) {
				if (!options || typeof options[method] !== "function") throw new Error("Session List Recovery 缺少 " + method + " adapter");
			}
			const now = typeof options.now === "function" ? options.now : Date.now;
			const sleep = typeof options.sleep === "function" ? options.sleep : function (ms) { return new Promise(function (resolve) { window.setTimeout(resolve, ms); }); };
			const timeoutMs = Math.max(100, Number(options.timeoutMs || 8000));
			const retryDelays = Array.isArray(options.retryDelays) && options.retryDelays.length ? options.retryDelays : [0, 150, 350, 700, 1200, 1800, 2500];
			const isUnknownSession = typeof options.isUnknownSession === "function" ? options.isUnknownSession : function (error) {
				return /sessions\.(?:select|retain): unknown session/i.test(String(error && error.message || error || ""));
			};
			const active = new Map();

			function ready(sessionId) {
				return typeof options.addressable === "function" ? options.addressable(sessionId) : Boolean(options.summary(sessionId) && options.binding(sessionId));
			}

			async function synchronize(sessionId) {
				const expiresAt = now() + timeoutMs;
				let attempt = 0;
				while (!ready(sessionId) && now() < expiresAt) {
					try { await options.refresh(); }
					catch (error) {
						// An aborted or temporarily failed list request is recoverable here. The
						// deadline still bounds retries when the DSH service is genuinely down.
					}
					if (ready(sessionId)) return;
					const remaining = expiresAt - now();
					if (remaining <= 0) break;
					const delay = Math.max(0, Number(retryDelays[Math.min(attempt, retryDelays.length - 1)]) || 0);
					attempt += 1;
					await sleep(Math.min(delay, remaining));
				}
				if (!ready(sessionId)) throw new Error("对话列表同步超时，请刷新页面后重试：" + sessionId);
			}

			function wait(sessionId) {
				if (ready(sessionId)) return Promise.resolve();
				if (active.has(sessionId)) return active.get(sessionId);
				const task = synchronize(sessionId).finally(function () { active.delete(sessionId); });
				active.set(sessionId, task);
				return task;
			}

			async function open(sessionId) {
				try { await options.open(sessionId); return; }
				catch (error) { if (!isUnknownSession(error)) throw error; }
				await wait(sessionId);
				await options.open(sessionId);
			}

			return Object.freeze({ ready: ready, wait: wait, open: open });
		}

		// alpha.2 exposes Session creation and preset selection on separate controllers.
		function createConversationHostAdapter(ctx) {
			let injectedAgentPresets;
			if (ctx && typeof ctx.inject === "function") {
				ctx.inject(["remote.agentPresets"], function (scope) {
					const service = scope.remote.agentPresets;
					injectedAgentPresets = service;
					return function () {
						if (injectedAgentPresets === service) injectedAgentPresets = undefined;
					};
				});
			}
			return Object.freeze({
				workspaceId: function (snapshot, sessionId) {
					const items = snapshot.items || [];
					const owner = sessionId && items.find(function (item) { return (item.sessionIds || []).includes(sessionId); });
					return (owner || items[0] || {}).workspaceId || "";
				},
				// uiWorkspace.connectWorkspace may reuse a blank Session that already has a
				// Tavern opening and a locked preset. New conversations must have their own Session.
				connectWorkspace: function (workspaceId) { return typeof ctx.sessions.retain === "function" ? tavernHostNavigationFor(ctx).create({ workspaceId: workspaceId }) : ctx.sessions.create({ workspaceId: workspaceId }); },
				forkSession: function (sessionId, atSeq) {
					if (!ctx.sessions || typeof ctx.sessions.fork !== "function") throw new Error("当前 DSH 版本不支持原生分叉，请升级 DSH 后重试");
					return typeof ctx.sessions.retain === "function" ? tavernHostNavigationFor(ctx).fork(sessionId, atSeq) : ctx.sessions.fork({ sessionId: sessionId, atSeq: atSeq, increaseTitle: true });
				},
				ensurePreset: async function (sessionId, request) {
					// Select before writing the opening; the Session stream publishes preset state.
					// Keep Tavern's private Skill roots; its preset also mounts Cordis tools for card workbenches.
					const agentPreset = "tavern";
					let agentPresets = injectedAgentPresets;
					if (!agentPresets) {
						try {
							agentPresets = ctx.remote && ctx.remote.agentPresets;
						} catch (error) {
							if (!error || !/without inject/.test(String(error.message || error))) throw error;
						}
					}
					if (agentPresets && typeof agentPresets.select === "function") {
						const result = await agentPresets.select(sessionId, agentPreset);
						if (!result.ok) throw new Error(result.error && result.error.message || "无法切换到酒馆模式");
						return;
					}
					// DSHA 1.1 exposes the same host operation on the authenticated
					// connection API and wraps the result in the request envelope.
					const legacyAgentPresets = ctx.connection && ctx.connection.api && ctx.connection.api.agentPresets;
					if (!legacyAgentPresets || typeof legacyAgentPresets.select !== "function") throw new Error("当前 DSHA 版本不支持切换酒馆模式，请升级 DSHA 后重试");
					const response = await legacyAgentPresets.select({ sessionId: sessionId, agentPreset: agentPreset });
					const result = response && response.result;
					if (!result || !result.ok) throw new Error(result && result.error && result.error.message || "无法切换到酒馆模式");
				}
			});
		}

		function createConversationLifecycleModule(options) {
			for (const method of ["archiveCurrent", "resolveWorkspace", "connectWorkspace", "waitForSession", "ensurePreset", "createChat", "rememberPending", "finishOpen"]) {
				if (!options || typeof options[method] !== "function") throw new Error("Conversation Lifecycle 缺少 " + method + " adapter");
			}
			return {
				start: async function (request) {
					let phase = "清理当前空白对话";
					try {
						const preparedSessionId = typeof request.preparedSessionId === "string" ? request.preparedSessionId : "";
						await options.archiveCurrent(preparedSessionId);
						let sessionId = preparedSessionId;
						if (!sessionId) {
							phase = request.kind === "card" ? "准备卡片工作区" : "准备游玩工作区";
							const workspaceId = await options.resolveWorkspace(request);
							phase = "创建对话";
							sessionId = await options.connectWorkspace(workspaceId);
						}
						phase = "等待对话就绪";
						await options.waitForSession(sessionId);
                        const run = async function () {
						phase = "切换到酒馆模式";
						await options.ensurePreset(sessionId, request);
						phase = request.kind === "card" ? "创建创作工作台对话" : "写入人物卡开场白";
						await options.createChat(request, sessionId);
						phase = "同步并打开对话";
						const pending = Object.assign({}, request.pending || {}, { sessionId: sessionId, targetMode: request.targetMode });
						options.rememberPending(pending);
						await options.finishOpen(pending);
						return { sessionId: sessionId, pending: pending };
                        };
                        return await (options.usingSession ? options.usingSession(sessionId, run) : run());
					} catch (error) {
						const failure = error instanceof Error ? error : new Error(String(error || "创建对话失败"));
						failure.phase = phase;
						throw failure;
					}
				}
			};
		}

		function createConversationPrewarmModule(options) {
			for (const method of ["sessionIds", "resolveWorkspace", "connectWorkspace", "archiveSession"]) {
				if (!options || typeof options[method] !== "function") throw new Error("Conversation Prewarm 缺少 " + method + " adapter");
			}
			const now = typeof options.now === "function" ? options.now : Date.now;
			const report = typeof options.report === "function" ? options.report : function () {};
			let active = null;

			function clean(record) {
				if (!record) return;
                if (record.cleanupScheduled) return record.cleanupTask;
				record.cleanupScheduled = true;
				record.controller?.abort();
				record.cleanupTask = record.promise.then(async function (lease) {
                    lease.release?.();
					if (!lease.created) return;
					try { await options.archiveSession(lease.sessionId); }
					catch (error) { report({ phase: "cleanup-failed", key: record.key, sessionId: lease.sessionId, error: error }); }
				}, async function () {
                    if (record.created && record.sessionId) {
                        try { await options.archiveSession(record.sessionId); }
                        catch (error) { report({ phase: "cleanup-failed", key: record.key, sessionId: record.sessionId, error }); }
                    }
                });
                return record.cleanupTask;
			}

			function cancel() {
				const record = active;
				active = null;
				return clean(record);
			}

			function begin(request) {
				cancel();
				const key = String(request && request.key || "");
				const known = new Set(options.sessionIds());
				const startedAt = now();
				const record = { key: key, cleanupScheduled: false, promise: null, controller: options.prepareSession ? new AbortController() : null };
				record.promise = (async function () {
					const workspaceId = await options.resolveWorkspace(request || {});
					const sessionId = await options.connectWorkspace(workspaceId);
					record.sessionId = sessionId; record.created = !known.has(sessionId);
                    const reference = options.prepareSession ? await options.prepareSession(sessionId, { signal: record.controller.signal }) : null;
                    const lease = { sessionId: sessionId, created: record.created, ...(reference ? { release: () => reference.release() } : {}) };
					report({ phase: "ready", key: key, sessionId: sessionId, created: lease.created, elapsedMs: Math.max(0, now() - startedAt) });
					return lease;
				})();
				record.promise.catch(function (error) { report({ phase: "failed", key: key, elapsedMs: Math.max(0, now() - startedAt), error: error }); clean(record); });
				active = record;
				return record.promise;
			}

			async function claim(key, retainLease) {
				const record = active;
				if (!record || record.key !== String(key || "")) return "";
				active = null;
				const lease = await record.promise;
                if (retainLease) return lease;
                try { return lease.sessionId; } finally { lease.release?.(); }
			}

			return Object.freeze({ begin: begin, claim: claim, cancel: cancel });
		}

		function isIgnoredTavernError(value) {
			return /failed to fetch/i.test(String(value && value.message || value || "").trim());
		}

		function sanitizeTavernModuleFailure(value) {
			if (!value || value.phase !== "module-load") return null;
			function url(raw) { try { const parsed = new URL(String(raw)); return /^https?:$/.test(parsed.protocol) ? (parsed.origin + parsed.pathname).slice(0, 500) : ""; } catch (_) { return ""; } }
			return { phase: "module-load", reason: ["offline", "http", "network-policy", "unknown"].includes(value.reason) ? value.reason : "unknown",
				message: String(value.message || "").replace(/https?:\/\/[^\s"'<>]+/gi, url).replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, "[REDACTED]").slice(0, 1000),
				references: (Array.isArray(value.references) ? value.references : []).slice(0, 8).map(url).filter(Boolean),
				resources: (Array.isArray(value.resources) ? value.resources : []).slice(0, 8).filter(function (entry) { return entry && Number.isInteger(entry.status) && entry.status >= 400 && entry.status <= 599; }).map(function (entry) { return { url: url(entry.url), status: entry.status, ...(["RESOURCE_FAKE_IP_DNS","RESOURCE_DNS_POLICY","TRUSTED_PROXY_CONNECTION_FAILED","RESOURCE_LOAD_FAILED"].includes(entry.code)?{code:entry.code}:{}) }; }).filter(function (entry) { return entry.url; }) };
		}

		const tavernErrorHub = (function () {
			const storageKey = "dsh-tavern:error-history:v1";
			function loadItems() {
				try {
					const value = JSON.parse(window.sessionStorage.getItem(storageKey) || "[]");
					return Array.isArray(value) ? value.filter(function (item) {
						return item && typeof item.id === "string" && typeof item.source === "string" && typeof item.message === "string";
					}).slice(0, 1).map(function (item) { return Object.assign({}, item, { moduleFailure: sanitizeTavernModuleFailure(item.moduleFailure) }); }) : [];
				} catch (_) { return []; }
			}
			let items = loadItems();
			let sequence = Date.now();
			const listeners = new Set();
			function emit() {
				try { window.sessionStorage.setItem(storageKey, JSON.stringify(items)); } catch (_) {}
				listeners.forEach(function (listener) { listener(items.slice()); });
			}
			return {
				getSnapshot: function () { return items.slice(); },
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				report: function (source, error, context) {
					if (isIgnoredTavernError(error) && !error?.dshTavernModuleFailure) return;
					const message = String(error && error.message || error || "").trim();
					if (!message) return;
					const scope = String(source || "DSH Tavern");
					const sessionId = String(context?.sessionId || "");
					const now = Date.now();
					const existing = items[0] && items[0].source === scope && items[0].message === message && String(items[0].sessionId || '') === sessionId ? items[0] : null;
					if (existing) {
						items = [{ id: existing.id, source: scope, message: message, firstAt: existing.firstAt, lastAt: now, count: existing.count + 1, moduleFailure: sanitizeTavernModuleFailure(error && error.dshTavernModuleFailure) || existing.moduleFailure }];
					} else {
						items = [{ id: "tavern-error-" + (++sequence), source: scope, message: message, firstAt: now, lastAt: now, count: 1, moduleFailure: sanitizeTavernModuleFailure(error && error.dshTavernModuleFailure) }];
					}
					items[0].sessionId = sessionId;
					emit();
				},
				dismiss: function (id) { items = items.filter(function (item) { return item.id !== id; }); emit(); },
				resolve: function (source, beforeAt) {
					if (!items[0] || items[0].source !== String(source || "")) return;
					const cutoff = Number(beforeAt);
					if (Number.isFinite(cutoff) && Number(items[0].lastAt) >= cutoff) return;
					items = [];
					emit();
				},
				clear: function () { items = []; emit(); }
			};
		})();

		function usePersistentError(source) {
			const [error, setLocalError] = React.useState("");
			const lastReported = React.useRef("");
			const setError = React.useCallback(function (value) {
				const message = String(value && value.message || value || "");
				const visible = isIgnoredTavernError(message) ? "" : message;
				setLocalError(visible);
				if (!visible) tavernErrorHub.resolve(source);
				else if (visible !== lastReported.current) tavernErrorHub.report(source, visible);
				lastReported.current = visible;
			}, [source]);
			return [error, setError];
		}

		function formatErrorTime(ts) {
			const date = new Date(ts);
			return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0") + ":" + String(date.getSeconds()).padStart(2, "0");
		}

		function copyErrorText(text) {
			if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
				navigator.clipboard.writeText(text).catch(function () { console.warn("dsh-tavern: 复制失败，请手动选择文本。\n" + text); });
			} else console.warn("dsh-tavern: 当前环境不支持剪贴板，请手动选择文本。\n" + text);
		}

		/**
		 * In-app replacement for window.prompt.
		 *
		 * Electron never implements window.prompt, so every previous caller failed
		 * silently on desktop: it returns undefined (or throws), so guards written as
		 * `value === null` fell through and the async caller swallowed the result.
		 * This uses a modal <dialog> instead, so it behaves identically on every client.
		 *
		 * Resolves with the trimmed value, or null when cancelled.
		 * options: { title, description, initialValue, placeholder, maxLength, confirmLabel, onSubmit }
		 * When onSubmit is supplied the dialog stays open showing busy/error state until
		 * it settles, which preserves the previous "save, then close" semantics.
		 */
		function askTavernText(options) {
			const opts = options && typeof options === "object" ? options : {};
			if (typeof document === "undefined") return Promise.resolve(null);
			return new Promise(function (resolve) {
				const dialog = document.createElement("dialog");
				dialog.className = "dsh-tavern-prompt";
				dialog.setAttribute("aria-label", String(opts.title || "输入"));

				const panel = document.createElement("div");
				panel.className = "dsh-tavern-prompt-panel";

				const title = document.createElement("div");
				title.className = "dsh-tavern-prompt-title";
				title.textContent = String(opts.title || "输入");
				panel.append(title);

				if (opts.description) {
					const description = document.createElement("div");
					description.className = "dsh-tavern-question-sub";
					description.textContent = String(opts.description);
					panel.append(description);
				}

				const input = document.createElement("input");
				input.type = "text";
				input.className = "dsh-tavern-prompt-input";
				input.autocomplete = "off";
				input.spellcheck = false;
				input.value = opts.initialValue === undefined || opts.initialValue === null ? "" : String(opts.initialValue);
				if (opts.placeholder) input.placeholder = String(opts.placeholder);
				const maxLength = Number(opts.maxLength);
				input.maxLength = Number.isFinite(maxLength) && maxLength > 0 ? maxLength : 200;
				panel.append(input);

				const errorLine = document.createElement("div");
				errorLine.className = "dsh-tavern-prompt-error";
				errorLine.setAttribute("role", "alert");
				errorLine.hidden = true;
				panel.append(errorLine);

				const actions = document.createElement("div");
				actions.className = "dsh-tavern-prompt-actions";
				const cancelButton = document.createElement("button");
				cancelButton.type = "button";
				cancelButton.className = "dsh-tavern-btn";
				cancelButton.textContent = "取消";
				const confirmButton = document.createElement("button");
				confirmButton.type = "button";
				confirmButton.className = "dsh-tavern-btn";
				const confirmLabel = String(opts.confirmLabel || "确认");
				confirmButton.textContent = confirmLabel;
				actions.append(cancelButton, confirmButton);
				panel.append(actions);

				dialog.append(panel);

				let settled = false;
				let busy = false;
				function finish(value) {
					if (settled) return;
					settled = true;
					dialog.close();
					resolve(value);
				}
				function cancel() { if (!busy) finish(null); }
				function setBusy(next) {
					busy = next;
					input.disabled = next;
					cancelButton.disabled = next;
					confirmButton.disabled = next || input.value.trim() === "";
					confirmButton.textContent = next ? "保存中…" : confirmLabel;
				}
				async function submit() {
					if (busy) return;
					const value = input.value.trim();
					if (value === "") return;
					if (typeof opts.onSubmit !== "function") { finish(value); return; }
					errorLine.hidden = true;
					setBusy(true);
					try { await opts.onSubmit(value); finish(value); }
					catch (error) {
						setBusy(false);
						errorLine.textContent = String(error && error.message || error);
						errorLine.hidden = false;
						input.focus();
					}
				}

				input.addEventListener("input", function () { if (!busy) confirmButton.disabled = input.value.trim() === ""; });
				input.addEventListener("keydown", function (event) {
					if (event.key !== "Enter" || event.isComposing === true) return;
					event.preventDefault();
					void submit();
				});
				cancelButton.addEventListener("click", cancel);
				confirmButton.addEventListener("click", function () { void submit(); });
				// <dialog> covers the viewport, so backdrop clicks target the element itself.
				dialog.addEventListener("click", function (event) { if (event.target === dialog) cancel(); });
				dialog.addEventListener("cancel", function (event) { event.preventDefault(); cancel(); });
				dialog.addEventListener("close", function () {
					dialog.remove();
					if (!settled) { settled = true; resolve(null); }
				}, { once: true });

				document.body.append(dialog);
				setBusy(false);
				dialog.showModal();
				input.focus();
				if (typeof input.select === "function") input.select();
			});
		}

		function TavernErrorCenter() {
			const [items, setItems] = React.useState(tavernErrorHub.getSnapshot());
			React.useEffect(function () { return tavernErrorHub.subscribe(setItems); }, []);
			const modalState=useTavernModalState();
			const [target,setTarget]=React.useState(null);
			React.useLayoutEffect(function(){
				if(!items.length){setTarget(null);return;}
				const container=document.createElement('div');
				container.className='dsh-tavern-error-portal';
				if(modalState.modal){container.dataset.inModal='true';modalState.modal.prepend(container);}else document.body.appendChild(container);
				setTarget(container);
				return()=>container.remove();
			},[modalState.modal,!!items.length]);
			if (!items.length) return null;
			const h = React.createElement;
			const item = items[0];
			const text = "[" + formatErrorTime(item.lastAt) + "] " + item.source + (item.count > 1 ? "（重复 " + item.count + " 次）" : "") + "\n" + item.message + (item.moduleFailure ? "\n" + JSON.stringify(item.moduleFailure, null, 2) : "");
			return target?ReactDom.createPortal(h("section", { className: "dsh-tavern-error-center", style:{zIndex:modalState.layer+1}, role: "region", "aria-label": "DSH Tavern 错误记录" },
				h("div", { className: "dsh-tavern-error-center-head" }, h("span", null, "最新错误"), h("button", { className: "dsh-tavern-btn", onClick: function () { copyErrorText(text); } }, "复制"), h("button", { className: "dsh-tavern-btn", onClick: tavernErrorHub.clear }, "清除")),
				h("div", { className: "dsh-tavern-error-list" }, h("article", { className: "dsh-tavern-error-item", key: item.id },
					h("div", { className: "dsh-tavern-error-meta" }, h("span", null, item.source), item.count > 1 ? h("span", null, "重复 " + item.count + " 次") : null, h("time", { dateTime: new Date(item.lastAt).toISOString() }, formatErrorTime(item.lastAt))),
					h("div", { className: "dsh-tavern-error-message" }, item.message),
                    item.sessionId && /数据库.*(?:冲突|恢复|同步)/.test(item.message) ? h("button", {type:"button",className:"dsh-tavern-btn",onClick:()=>requestTavernScriptUi({sessionId:item.sessionId,kind:'extension-sp-database'})},"打开 SP 数据库") : null,
					item.moduleFailure ? h("details", { className: "dsh-tavern-module-error-details" }, h("summary", null, "查看详情"),
						h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, "阶段：模块加载\n原因：" + ({ offline: "浏览器离线", http: "依赖请求返回 HTTP 错误", unknown: "浏览器未提供确切原因" }[item.moduleFailure.reason] || "未知") + "\n浏览器信息：" + (item.moduleFailure.message || "未提供") + "\n脚本引用（不代表已确认失败）：\n" + (item.moduleFailure.references || []).join("\n") + "\n同期失败资源（浏览器可见范围）：\n" + (item.moduleFailure.resources || []).map(function (entry) { return entry.url + " — HTTP " + entry.status; }).join("\n")),
						h("p", null, "刷新将重新初始化页面脚本，请先保存未提交的输入。"),
						h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { window.location.reload(); } }, "刷新页面重试")) : null
				))
			),target):null;
		}


		const tavernSessionModes = { values: {}, listeners: new Set() };
		function publishSessionModes(items) {
			const next = {};
			(items || []).forEach(function (item) { next[item.sessionId] = item.mode || "story"; });
			tavernSessionModes.values = next;
			tavernSessionModes.listeners.forEach(function (listener) { listener(next); });
		}
		function publishSessionMode(sessionId, mode) {
			const next = Object.assign({}, tavernSessionModes.values, { [sessionId]: mode });
			tavernSessionModes.values = next;
			tavernSessionModes.listeners.forEach(function (listener) { listener(next); });
		}
		function useTavernSessionMode(sessionId) {
			const [values, setValues] = React.useState(tavernSessionModes.values);
			React.useEffect(function () { tavernSessionModes.listeners.add(setValues); return function () { tavernSessionModes.listeners.delete(setValues); }; }, []);
			return values[sessionId] || "";
		}
		function escapeOpeningPreviewText(value) {
			return String(value || "")
				.replace(/&/g, "&amp;")
				.replace(/</g, "&lt;")
				.replace(/>/g, "&gt;")
				.replace(/\"/g, "&quot;")
				.replace(/'/g, "&#39;");
		}

		function isHtmlOpening(value) {
			return /<\/?[a-z][^>]*>/i.test(String(value || ""));
		}

		function tavernStaticAssetUrl(value) {
			const source = String(value || "");
			try{const url=new URL(source,document.baseURI);if(url.origin===new URL(document.baseURI).origin&&url.pathname.startsWith('/api/dsh-tavern/'))return source;}catch{}
			return /^https?:\/\//i.test(source) ? "/api/dsh-tavern/static-assets?url=" + encodeURIComponent(source) : source;
		}

		function rewriteTavernStaticMarkup(value) {
			function replace(_match, prefix, quote, url) { return prefix + quote + tavernStaticAssetUrl(url) + quote; }
			const rewritten = String(value || "")
				.replace(/(\b(?:src|poster)\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi, replace)
				.replace(/(<link\b[^>]*\bhref\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi, replace)
				.replace(/(\s(?:src|poster)\s*=\s*)(https?:\/\/[^\s"'`<>]+)/gi, function (_match, prefix, url) { return prefix + '"' + tavernStaticAssetUrl(url) + '"'; })
				.replace(/(<link\b[^>]*\shref\s*=\s*)(https?:\/\/[^\s"'`<>]+)/gi, function (_match, prefix, url) { return prefix + '"' + tavernStaticAssetUrl(url) + '"'; })
				.replace(/(url\(\s*)(["']?)(https?:\/\/[^"')\s]+)\2(\s*\))/gi, function (_match, prefix, quote, url, suffix) { return prefix + quote + tavernStaticAssetUrl(url) + quote + suffix; })
				.replace(/(\bfrom\s*|\bimport\s*)(["'])(https?:\/\/[^"']+)\2/g, replace)
				.replace(/(\bimport\s*\(\s*)(["'])(https?:\/\/[^"']+)\2/g, replace);
			// Media must retain native streaming/Range requests instead of the bounded whole-file cache.
			return rewritten.replace(/<(?:video|audio|source)\b[^>]*>/gi, function (tag) {
				return tag.replace(/(\ssrc\s*=\s*)(["'])(\/api\/dsh-tavern\/static-assets\?url=([^"']+))\2/gi, function (_match, prefix, quote, proxy, url) {
					return prefix + quote + decodeURIComponent(url) + quote;
				});
			});
		}

		function tavernStaticAssetShim() {
			return '<script data-dsh-dynamic-modules>(' + installTavernDynamicModuleResolver.toString() + ')();<\/script>' + '<script data-dsh-tavern-static-cache>(function(){function proxy(value){var source=String(value||"");if(window.__dshTavernScopeAsset)return window.__dshTavernScopeAsset(source);return /^https?:\\/\\//i.test(source)?"/api/dsh-tavern/static-assets?url="+encodeURIComponent(source):source;}function css(value){return String(value||"").replace(/url\\(\\s*(["\\\']?)(https?:\\/\\/[^"\\\')\\s]+)\\1\\s*\\)/gi,function(_,quote,url){return "url("+quote+proxy(url)+quote+")";});}window.__dshTavernStaticAssetUrl=proxy;var nativeSet=Element.prototype.setAttribute;Element.prototype.setAttribute=function(name,value){var key=String(name||"").toLowerCase(),tag=String(this.tagName||"").toLowerCase();if(!(key==="src"&&/^(video|audio|source)$/.test(tag))&&(key==="src"||key==="poster"||(key==="href"&&tag==="link"))&&/^https?:\\/\\//i.test(String(value||"")))value=proxy(value);else if(key==="style")value=css(value);return nativeSet.call(this,name,value);};[["HTMLImageElement","src"],["HTMLScriptElement","src"],["HTMLVideoElement","poster"],["HTMLIFrameElement","src"],["HTMLLinkElement","href"]].forEach(function(row){var Type=window[row[0]],descriptor=Type&&Object.getOwnPropertyDescriptor(Type.prototype,row[1]);if(!descriptor||!descriptor.set||!descriptor.get)return;try{Object.defineProperty(Type.prototype,row[1],{configurable:descriptor.configurable,enumerable:descriptor.enumerable,get:descriptor.get,set:function(value){return descriptor.set.call(this,proxy(value));}});}catch(e){}});if(window.CSSStyleDeclaration&&CSSStyleDeclaration.prototype.setProperty){var nativeProperty=CSSStyleDeclaration.prototype.setProperty;CSSStyleDeclaration.prototype.setProperty=function(name,value,priority){return nativeProperty.call(this,name,css(value),priority);};}new MutationObserver(function(records){records.forEach(function(record){var node=record.target;if(!node||node.nodeType!==1)return;["src","poster"].forEach(function(name){if(name==="src"&&/^(video|audio|source)$/i.test(node.tagName))return;var value=node.getAttribute&&node.getAttribute(name);if(/^https?:\\/\\//i.test(String(value||""))){var projected=proxy(value);if(projected!==value)nativeSet.call(node,name,projected);}});if(String(node.tagName||"").toLowerCase()==="link"){var href=node.getAttribute("href");if(/^https?:\\/\\//i.test(String(href||""))){var projectedHref=proxy(href);if(projectedHref!==href)nativeSet.call(node,"href",projectedHref);}}var style=node.getAttribute&&node.getAttribute("style");if(style&&/https?:\\/\\//i.test(style)){var projectedStyle=css(style);if(projectedStyle!==style)nativeSet.call(node,"style",projectedStyle);}});}).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:["src","href","poster","style"]});})();<\/script>' + '<script data-dsh-script-images>(' + installTavernScriptImageProjection.toString() + ')();<\/script>';
		}

        function installTavernDynamicModuleResolver() {
            window.__dshTavernResolveModuleSpecifier = function (value, base) {
                const source=String(value);
                if(!/^(?:\.{1,2}\/|\/|https?:\/\/)/i.test(source))return source;
                const url=new URL(source,base).href;
                const scoped=window.__dshTavernStaticAssetUrl?window.__dshTavernStaticAssetUrl(url):'/api/dsh-tavern/static-assets?url='+encodeURIComponent(url);
                return new URL(scoped,document.baseURI).href;
            };
        }

        function installTavernScriptImageProjection(){
            const prefix='/user/images/unified-statusbar/';
            function proxy(value){const source=String(value||''),path=source.startsWith('/')?source:'/'+source;const next=path.startsWith(prefix)?'/api/dsh-tavern/script-images/'+path.slice(prefix.length):source;return window.__dshTavernScopeAsset?window.__dshTavernScopeAsset(next):next}
            function css(value){return String(value||'').replace(/url\(\s*(["']?)(\/?user\/images\/unified-statusbar\/[^"')]+)\1\s*\)/gi,(_,q,url)=>'url('+q+proxy(url)+q+')')}
            const image=window.HTMLImageElement,descriptor=image&&Object.getOwnPropertyDescriptor(image.prototype,'src');
            if(descriptor?.set)Object.defineProperty(image.prototype,'src',{...descriptor,set(value){descriptor.set.call(this,proxy(value))}});
            function scan(element){if(element?.nodeType!==1)return;if(element.tagName==='IMG'){const src=element.getAttribute('src'),next=proxy(src);if(src&&src!==next)element.setAttribute('src',next)}const style=element.getAttribute('style');if(style&&css(style)!==style)element.setAttribute('style',css(style));for(const child of element.querySelectorAll('img,[style]')){const value=child.tagName==='IMG'?child.getAttribute('src'):null;if(value&&proxy(value)!==value)child.setAttribute('src',proxy(value));const st=child.getAttribute('style');if(st&&css(st)!==st)child.setAttribute('style',css(st))}}
            new MutationObserver(records=>{for(const record of records){if(record.type==='childList')for(const node of record.addedNodes)scan(node);else scan(record.target)}}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','style']});scan(document.documentElement);
        }

		function tavernIconDependencies() {
			return '<link rel="stylesheet" data-dsh-tavern-icons href="/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css">';
		}

		const tavernHostStylesheetBridges = new WeakMap();
		function bundledTavernStylesheetHref(value) {
			const source = String(value || "");
			const href = source.split(/[?#]/)[0];
			const cdnjs = /^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/[^/]+\/css\/all(?:\.min)?\.css$/i.test(href);
			const jsdelivr = /^https:\/\/(?:cdn|testingcf)\.jsdelivr\.net\/npm\/@fortawesome\/fontawesome-free@[^/]+\/css\/all(?:\.min)?\.css$/i.test(href);
			if (cdnjs || jsdelivr) return "/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css";
			return source;
		}

		function createTavernHostStylesheetBridge(options) {
			const hostWindow = options && options.window || window;
			let entry = tavernHostStylesheetBridges.get(hostWindow);
			if (entry) {
				entry.references += 1;
				return function () { release(); };
			}
			const Link = hostWindow && hostWindow.HTMLLinkElement;
			const prototype = Link && Link.prototype;
			const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "href");
			if (!descriptor || descriptor.configurable === false || typeof descriptor.set !== "function") return function () {};
			const nativeSet = descriptor.set;
			const bridgedSet = function (value) { return nativeSet.call(this, bundledTavernStylesheetHref(value)); };
			Object.defineProperty(prototype, "href", Object.assign({}, descriptor, { set: bridgedSet }));
            // Trusted scripts use host jQuery to mount UI, while their own document
            // remains an iframe. Its icon stylesheet cannot style those host nodes.
            const hostDocument = hostWindow.document;
            let icons = null;
            if (hostDocument && hostDocument.head && hostDocument.createElement) {
                icons = hostDocument.createElement("link");
                icons.rel = "stylesheet";
                icons.setAttribute("data-dsh-tavern-host-icons", "");
                icons.href = "/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css";
                hostDocument.head.appendChild(icons);
            }
			entry = { prototype: prototype, descriptor: descriptor, bridgedSet: bridgedSet, references: 1, icons: icons };
			tavernHostStylesheetBridges.set(hostWindow, entry);
			function release() {
				if (!entry || entry.references <= 0) return;
				entry.references -= 1;
				if (entry.references > 0) return;
                if (entry.icons) entry.icons.remove();
				const current = Object.getOwnPropertyDescriptor(entry.prototype, "href");
				if (current && current.set === entry.bridgedSet) Object.defineProperty(entry.prototype, "href", entry.descriptor);
				tavernHostStylesheetBridges.delete(hostWindow);
			}
			return release;
		}

		function createTavernHostArtifactScope(options) {
			const hostDocument = options && options.document;
			const owned = new Set();
			const isOwned=node=>owned.has(node)||Boolean(node?.getAttribute?.('data-dsh-tavern-artifact-owner')&&(options.ownerToken===node.getAttribute('data-dsh-tavern-artifact-owner')||options.ownsToken?.(node.getAttribute('data-dsh-tavern-artifact-owner'))));
			const roots = [hostDocument && hostDocument.head, hostDocument && hostDocument.body,hostDocument?.getElementById?.('extensionsMenu'),hostDocument?.querySelector?.('#options > .options-content')].filter(Boolean);
			const baselines = roots.map(function (root) {
				return { root: root, nodes: new Set(Array.from(root.childNodes || root.children || [])) };
			});
			let disposed = false;
            const Observer=hostDocument?.defaultView?.MutationObserver;
            // Card overlays go above the conversation, sidebar and side panels (root z <= 50) and
            // below DSH menus, dialogs, toasts and the error center (>= 60). 51-59 keeps the card's
            // own order by magnitude. Owner tokens are data-dsh-* too, so ownership alone decides.
            const observer=Observer?new Observer(records=>{for(const record of records)for(const node of record.addedNodes||[]){if(!isOwned(node)||node.parentNode!==hostDocument.body||!node.style)continue;const css=hostDocument.defaultView.getComputedStyle(node),z=css.zIndex==='auto'?0:Number(css.zIndex);if(css.position==='fixed'&&Number.isFinite(z)&&z>=0)node.style.setProperty('z-index',String(51+Math.min(8,Math.floor(Math.log10(Math.max(1,z))))),'important')}}):null;
            observer?.observe(hostDocument.body,{childList:true});
			return Object.freeze({
				own: function(node) { if(!disposed&&node)owned.add(node);return node; },
				dispose: function () {
					if (disposed) return;
					disposed = true;observer?.disconnect();
					for (const baseline of baselines) {
						const current = Array.from(baseline.root.childNodes || baseline.root.children || []);
						for (const node of current) {
							if (baseline.nodes.has(node) || !isOwned(node)) continue;
                            // Host roots and other plugin containers have independent lifetimes.
                            // Never remove them merely because they were mounted after this script.
                            const hostOwned=String(node.id||'').startsWith('dsh-')||String(node.className||'').split(/\s+/).some(name=>name.startsWith('dsh-'))||Array.from(node.attributes||[]).some(attr=>attr.name.startsWith('data-dsh-'));
                            if(hostOwned&&!isOwned(node))continue;
							owned.delete(node);
							if (node && typeof node.remove === "function") node.remove();
							else if (baseline.root && typeof baseline.root.removeChild === "function") baseline.root.removeChild(node);
						}
					}
				}
			});
		}

		// The server tags only nodes made by parent.document.createElement. Trusted cards also
		// mount through host jQuery, nodes built in their own frame and insertAdjacentHTML (Z91),
		// so direct body/head insertions are attributed here while a trusted frame is claimed.
		const tavernHostInsertionStates = new WeakMap();
		function tavernHostInsertionHostOwned(node) {
			const className = node.className && typeof node.className === "object" ? node.className.baseVal : node.className;
			return typeof node.tavernCompatibilityOwners === "number" || String(node.id || "").startsWith("dsh-") || String(className || "").split(/\s+/).some(name => name.startsWith("dsh-")) || Array.from(node.attributes || []).some(attr => attr.name.startsWith("data-dsh-"));
		}
		function resolveTavernHostInsertion(claimants, hostDocument, added, origins, stack) {
			const pick = claimant => claimant.token || claimant.group || "";
			// A node built in a claimed frame's own document names its frame.
			for (const node of added) {
				const origin = origins.get(node);
				if (!origin || origin === hostDocument) continue;
				const owner = claimants.find(claimant => (claimant.frames() || []).some(frame => { try { return frame && frame.contentDocument === origin; } catch (_) { return false; } }));
				if (owner) return pick(owner);
			}
			// Otherwise the nearest non-library caller decides. Host code (React portals rendered
			// while a card dispatches an event, DSH roots) stays untagged.
			const frames = String(stack || "").split("\n").map(line => line.trim()).filter(line => /:\d+:\d+\)?$/.test(line)).slice(1);
			const nearest = frames.find(line => !/\/api\/dsh-tavern\/vendor\/runtime-assets\//.test(line));
			if (!nearest || !/(?:^|[\s(@])(?:about:srcdoc|dsh-tavern-script:|blob:|data:)|\/api\/dsh-tavern\/(?:static-assets|frame-assets\/|remote-assets\/)/.test(nearest)) return "";
			// Card modules carry //# sourceURL=dsh-tavern-script:<id> (inline and cached remote).
			let candidates = claimants;
			for (const line of frames) {
				const match = /dsh-tavern-script:([^\s):/]+)/.exec(line) || /[?&]scriptId=([^&\s):#]+)/.exec(line);
				if (!match) continue;
				let id = match[1];
				try { id = decodeURIComponent(id); } catch (_) {}
				const owners = claimants.filter(claimant => Array.from(claimant.scriptIds() || [], String).includes(id));
				if (owners.length) { candidates = owners; break; }
			}
			if (candidates.length === 1) return pick(candidates[0]);
			const groups = new Set(candidates.map(claimant => claimant.group || ""));
			return groups.size === 1 ? Array.from(groups)[0] : "";
		}
		function claimTavernHostInsertions(hostDocument, claimant) {
			if (!claimant || !hostDocument || !hostDocument.defaultView || !hostDocument.body || !hostDocument.head) return function () {};
			let state = tavernHostInsertionStates.get(hostDocument);
			if (!state) {
				state = { claimants: new Set(), wrapped: [] };
				const current = state;
				for (const root of [hostDocument.head, hostDocument.body]) for (const name of ["appendChild", "insertBefore", "append", "prepend", "insertAdjacentElement", "insertAdjacentHTML"]) {
					const native = root[name];
					if (typeof native !== "function" || Object.prototype.hasOwnProperty.call(root, name)) continue;
					const wrapper = function () {
						if (this !== root || !current.claimants.size) return native.apply(this, arguments);
						const child = arguments[0];
						if ((name === "append" || name === "appendChild") && arguments.length === 1 &&
							child?.localName === "iframe" && child.parentNode === root &&
							child.hasAttribute("data-dsh-tavern-artifact-owner")) {
							if (!child.nextSibling || typeof root.moveBefore === "function") {
								if (child.nextSibling) root.moveBefore(child, null);
								return name === "appendChild" ? child : undefined;
							}
						}
						const before = new Set(root.childNodes), origins = new Map();
						for (const value of arguments) if (value && typeof value === "object" && typeof value.nodeType === "number") for (const node of value.nodeType === 11 ? Array.from(value.childNodes) : [value]) origins.set(node, node.ownerDocument);
						const result = native.apply(this, arguments);
						const added = Array.from(root.childNodes).filter(node => !before.has(node) && node.nodeType === 1 && !tavernHostInsertionHostOwned(node));
						if (added.length) {
							const limit = Error.stackTraceLimit;
							Error.stackTraceLimit = 40;
							const stack = new Error().stack;
							Error.stackTraceLimit = limit;
							const owner = resolveTavernHostInsertion(Array.from(current.claimants), hostDocument, added, origins, stack);
							if (owner) for (const node of added) node.setAttribute("data-dsh-tavern-artifact-owner", owner);
						}
						return result;
					};
					Object.defineProperty(root, name, { configurable: true, writable: true, value: wrapper });
					state.wrapped.push({ root, name, wrapper });
				}
				tavernHostInsertionStates.set(hostDocument, state);
			}
			const current = state;
			current.claimants.add(claimant);
			return function () {
				if (!current.claimants.delete(claimant) || current.claimants.size) return;
				for (const item of current.wrapped) if (item.root[item.name] === item.wrapper) delete item.root[item.name];
				if (tavernHostInsertionStates.get(hostDocument) === current) tavernHostInsertionStates.delete(hostDocument);
			};
		}

		const TAVERN_CARD_PHONE_HOST = '[id^="improved-phone-shadow-host-"]';
		const TAVERN_CARD_PHONE_BUTTON = '[id^="improved-phone-floating-button-"]';
		const TAVERN_CARD_PHONE_PARKING = '[data-dsh-tavern-card-app-parking]';
		const TAVERN_CARD_PHONE_SESSION = 'data-dsh-tavern-card-app-session';
		const TAVERN_CARD_PHONE_CSS = '/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css';
		const TAVERN_CARD_PHONE_FONTS = '/api/dsh-tavern/vendor/runtime-assets/fontawesome/webfonts/';
		let tavernCardIconCssPromise = null;
		function loadTavernCardIconCss() {
			if (!tavernCardIconCssPromise) tavernCardIconCssPromise = window.fetch(TAVERN_CARD_PHONE_CSS).then(function (response) {
				if (!response.ok) throw new Error("人物卡图标样式加载失败（HTTP " + String(response.status) + "）");
				return response.text();
			}).then(function (css) {
				return String(css).replace(/url\((['"]?)\.\.\/webfonts\//g, "url($1" + TAVERN_CARD_PHONE_FONTS);
			}).catch(function (error) {
				tavernCardIconCssPromise = null;
				throw error;
			});
			return tavernCardIconCssPromise;
		}
		function ensureTavernCardIconFonts(hostDocument) {
			if (!hostDocument || !hostDocument.head || typeof hostDocument.createElement !== "function") return;
			if (hostDocument.querySelector && hostDocument.querySelector('style[data-dsh-tavern-card-app-fonts]')) return;
			const fonts = hostDocument.createElement("style");
			fonts.setAttribute("data-dsh-tavern-card-app-fonts", "fontawesome");
			fonts.textContent = '@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:900;font-display:block;src:url("' + TAVERN_CARD_PHONE_FONTS + 'fa-solid-900.woff2") format("woff2")}\n'
				+ '@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:400;font-display:block;src:url("' + TAVERN_CARD_PHONE_FONTS + 'fa-regular-400.woff2") format("woff2")}\n'
				+ '@font-face{font-family:"Font Awesome 6 Brands";font-style:normal;font-weight:400;font-display:block;src:url("' + TAVERN_CARD_PHONE_FONTS + 'fa-brands-400.woff2") format("woff2")}';
			hostDocument.head.appendChild(fonts);
		}
		function ensureTavernCardAppParking(hostDocument) {
			if (!hostDocument || !hostDocument.body || typeof hostDocument.createElement !== "function") return null;
			let parking = hostDocument.querySelector && hostDocument.querySelector(TAVERN_CARD_PHONE_PARKING);
			if (parking) return parking;
			parking = hostDocument.createElement("div");
			parking.setAttribute("data-dsh-tavern-card-app-parking", "");
			parking.setAttribute("aria-hidden", "true");
			parking.hidden = true;
			hostDocument.body.appendChild(parking);
			return parking;
		}
		function createTavernCardAppPresence(options) {
			const hostWindow = options && options.window || window;
			const notify = options && typeof options.onChange === "function" ? options.onChange : function () {};
			const listeners = new Set();
			const schedule = options && options.setTimeout || (typeof hostWindow.setTimeout === "function" ? hostWindow.setTimeout.bind(hostWindow) : function () { return null; });
			const cancel = options && options.clearTimeout || (typeof hostWindow.clearTimeout === "function" ? hostWindow.clearTimeout.bind(hostWindow) : function () {});
			const graceMs = Math.max(0, Number(options && options.graceMs) || 5000);
			let timer = null;
			let disposed = false;
			let state = Object.freeze({ visible: false, attached: false, recovering: false });
			function publish(next) {
				state = Object.freeze(next);
				notify(state);
				listeners.forEach(function (listener) { listener(); });
			}
			function cancelPending() { if (timer !== null) { cancel(timer); timer = null; } }
			function change(attached) {
				if (disposed) return;
				if (attached) {
					cancelPending();
					publish({ visible: true, attached: true, recovering: false });
					return;
				}
				if (!state.visible || state.recovering) return;
				publish({ visible: true, attached: false, recovering: true });
				timer = schedule(function () {
					timer = null;
					if (disposed || state.attached) return;
					publish({ visible: false, attached: false, recovering: false });
				}, graceMs);
			}
			return Object.freeze({
				change: change,
				inspect: function () { return state; },
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				dispose: function () { disposed = true; cancelPending(); listeners.clear(); }
			});
		}
		const tavernCardAppPresence = createTavernCardAppPresence();
		function createTavernCardAppDock(options) {
			const hostDocument = options && options.document || document;
			const slot = options && options.slot;
			const sessionId = String(options && options.sessionId || "");
			const loadIconCss = options && options.loadIconCss || loadTavernCardIconCss;
			const notify = options && typeof options.onChange === "function" ? options.onChange : function () {};
			const Mutation = options && Object.prototype.hasOwnProperty.call(options, "MutationObserver") ? options.MutationObserver : (hostDocument.defaultView && hostDocument.defaultView.MutationObserver);
			const Resize = options && Object.prototype.hasOwnProperty.call(options, "ResizeObserver") ? options.ResizeObserver : (hostDocument.defaultView && hostDocument.defaultView.ResizeObserver);
			const scheduleScan = options.scheduleScan || (hostDocument.defaultView?.requestAnimationFrame ? run => hostDocument.defaultView.requestAnimationFrame(run) : run => setTimeout(run, 16));
			const cancelScan = options.cancelScan || (hostDocument.defaultView?.cancelAnimationFrame ? id => hostDocument.defaultView.cancelAnimationFrame(id) : id => clearTimeout(id));
			let scanFrame = null;
			let attached = null;
			let originalParent = null;
			let originalNext = null;
			let originalStyle = null;
			let floatingButton = null;
			let floatingDisplay = null;
			let mutationObserver = null;
			let resizeObserver = null;
			const candidateObservers = new Map();
			let disposed = false;

			function hasPhoneLayout(host) {
				const root = host && host.shadowRoot;
				return Boolean(root && typeof root.querySelector === "function" && root.querySelector(".phone-wrapper"));
			}

			function clearCandidateObserver(host) {
				const observer = candidateObservers.get(host);
				if (observer) observer.disconnect();
				candidateObservers.delete(host);
			}

			function watchCandidate(host) {
				if (typeof Mutation !== "function" || !host || !host.shadowRoot || candidateObservers.has(host)) return;
				const observer = new Mutation(function () {
					if (hasPhoneLayout(host)) { clearCandidateObserver(host); scan(); }
				});
				observer.observe(host.shadowRoot, { childList: true, subtree: true });
				candidateObservers.set(host, observer);
			}

			function installShadowDependencies(host) {
				const root = host && host.shadowRoot;
				if (!root) return false;
				const staleIcons = typeof root.querySelectorAll === "function"
					? Array.from(root.querySelectorAll('link[href*="font-awesome"], link[href*="fontawesome"], link[data-dsh-tavern-card-app-icons], style[data-dsh-tavern-card-app-icons]'))
					: [];
				const icons = root.ownerDocument.createElement("style");
				icons.setAttribute("data-dsh-tavern-card-app-icons", "fontawesome");
				root.appendChild(icons);
				staleIcons.forEach(function (item) { if (item && item !== icons && typeof item.remove === "function") item.remove(); });
				Promise.resolve(loadIconCss()).then(function (css) {
					if (icons.isConnected === false) return;
					icons.textContent = String(css || "");
				}).catch(function (error) { console.warn("人物卡图标样式加载失败", error); });
				let layout = root.querySelector('[data-dsh-tavern-card-app-layout]');
				if (!layout) {
					layout = root.ownerDocument.createElement("style");
					layout.setAttribute("data-dsh-tavern-card-app-layout", "phone");
					layout.layoutStyle = true;
					layout.textContent = '.phone-wrapper{position:absolute!important;top:10px!important;left:50%!important;right:auto!important;transform:translateX(-50%) scale(var(--dsh-tavern-card-app-scale,1))!important;transform-origin:top center!important}.phone-drag-btn,.phone-charm{display:none!important}';
					root.appendChild(layout);
				}
				return true;
			}

			function resize() {
				if (!attached) return;
				const available = Math.max(240, Number(slot && slot.clientWidth) || 384) - 24;
				const scale = Math.min(1, available / 360);
				attached.style.setProperty("--dsh-tavern-card-app-scale", String(scale));
				attached.style.height = String(Math.ceil(620 * scale)) + "px";
			}

			function attach(host) {
				if (!host || host === attached) return false;
				const ownerSessionId = host.getAttribute && host.getAttribute(TAVERN_CARD_PHONE_SESSION);
				if (ownerSessionId && sessionId && ownerSessionId !== sessionId) return false;
				if (!hasPhoneLayout(host)) { watchCandidate(host); return false; }
				clearCandidateObserver(host);
				if (attached) restore();
				attached = host;
				if (sessionId && host.setAttribute) host.setAttribute(TAVERN_CARD_PHONE_SESSION, sessionId);
				originalParent = host.parentNode;
				originalNext = host.nextSibling;
				originalStyle = host.getAttribute && host.getAttribute("style");
				slot.appendChild(host);
				ensureTavernCardIconFonts(hostDocument);
				if (!installShadowDependencies(host)) { restore(); return false; }
				host.style.position = "relative";
				host.style.inset = "auto";
				host.style.zIndex = "auto";
				host.style.width = "100%";
				host.style.overflow = "hidden";
				const phoneKey = String(host.id || "").slice("improved-phone-shadow-host-".length);
				floatingButton = hostDocument.getElementById && hostDocument.getElementById("improved-phone-floating-button-" + phoneKey) || hostDocument.querySelector(TAVERN_CARD_PHONE_BUTTON);
				if (floatingButton) {
					floatingDisplay = floatingButton.style.display;
					floatingButton.style.display = "none";
				}
				resize();
				notify(true);
				return true;
			}

			function restore() {
				if (!attached) return;
				const host = attached;
				attached = null;
				host.shadowRoot?.querySelector?.('[data-dsh-tavern-card-app-layout]')?.remove?.();
				if (originalStyle === null && host.removeAttribute) host.removeAttribute("style");
				else if (host.setAttribute) host.setAttribute("style", originalStyle || "");
				if (originalParent) {
					if (originalNext && originalNext.parentNode === originalParent && typeof originalParent.insertBefore === "function") originalParent.insertBefore(host, originalNext);
					else if (typeof originalParent.appendChild === "function") originalParent.appendChild(host);
				}
				if (floatingButton) floatingButton.style.display = floatingDisplay;
				originalParent = null; originalNext = null; originalStyle = null; floatingButton = null; floatingDisplay = null;
				notify(false);
			}

			function park() {
				if (!attached) return;
				const host = attached;
				attached = null;
				const parking = ensureTavernCardAppParking(hostDocument);
				if (parking && typeof parking.appendChild === "function") parking.appendChild(host);
				else host.style.display = "none";
				if (floatingButton) floatingButton.style.display = "none";
				originalParent = null; originalNext = null; originalStyle = null; floatingButton = null; floatingDisplay = null;
				notify(false);
			}

			function scan() {
				for (const host of candidateObservers.keys()) if(host.isConnected===false)clearCandidateObserver(host);
				if (disposed || attached) return;
				const hosts = hostDocument.querySelectorAll(TAVERN_CARD_PHONE_HOST);
				for (let index = 0; index < hosts.length; index += 1) if (attach(hosts[index])) break;
			}

			scan();
			if (typeof Mutation === "function" && hostDocument.body) {
				mutationObserver = new Mutation(function () {
					if (disposed || scanFrame !== null) return;
					scanFrame = scheduleScan(function () {
					scanFrame = null;
					if (disposed) return;
					if (attached && attached.isConnected === false) {
						attached = null; originalParent = null; originalNext = null; originalStyle = null;
						if (floatingButton) floatingButton.style.display = floatingDisplay;
						floatingButton = null; floatingDisplay = null;
						notify(false);
					}
					scan();
					});
				});
				mutationObserver.observe(hostDocument.body, { childList: true, subtree: true });
			}
			if (typeof Resize === "function" && slot) {
				resizeObserver = new Resize(resize);
				resizeObserver.observe(slot);
			}
			return Object.freeze({
				open: function () { const button = hostDocument.querySelector(TAVERN_CARD_PHONE_BUTTON); if (button && typeof button.click === "function") button.click(); },
				inspect: function () { return { attached: Boolean(attached) }; },
				dispose: function () { disposed = true; if (scanFrame !== null) cancelScan(scanFrame); scanFrame = null; if (mutationObserver) mutationObserver.disconnect(); if (resizeObserver) resizeObserver.disconnect(); candidateObservers.forEach(function (observer) { observer.disconnect(); }); candidateObservers.clear(); restore(); }
			});
		}

        function tavernVueRouterDependency() {
            // VueRouter executes against Vue immediately. Do not evaluate it after a failed Vue request.
            const tag='<script data-dsh-tavern-helper-dependency="vue-router" src="/api/dsh-tavern/vendor/runtime-assets/vue-router/vue-router.global.prod.js"><'+'/script>';
            return '<script data-dsh-vue-router-order>if(window.Vue)document.write('+JSON.stringify(tag).replace(/</g,'\\u003c')+');<\/script>';
        }
		function tavernHelperMessageDependencies() {
			return tavernIconDependencies()
				+ '<script data-dsh-tavern-helper-dependency="tailwind" src="/api/dsh-tavern/vendor/runtime-assets/tailwind/index.global.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="jquery" src="/api/dsh-tavern/vendor/runtime-assets/jquery/jquery.min.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="jquery-ui" src="/api/dsh-tavern/vendor/runtime-assets/jquery-ui/jquery-ui.min.js"><\/script>'
				+ '<link rel="stylesheet" data-dsh-tavern-helper-dependency="jquery-ui-theme" href="/api/dsh-tavern/vendor/runtime-assets/jquery-ui/themes/base/theme.min.css">'
				+ '<script data-dsh-tavern-helper-dependency="jquery-ui-touch-punch" src="/api/dsh-tavern/vendor/runtime-assets/jquery-ui-touch-punch/jquery.ui.touch-punch.min.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="vue" src="/api/dsh-tavern/vendor/runtime-assets/vue/vue.runtime.global.prod.js"><\/script>'
				+ tavernVueRouterDependency()
				+ '<script data-dsh-tavern-helper-dependency="lodash" src="/api/dsh-tavern/vendor/runtime-assets/lodash/lodash.min.js"><\/script>'
                + '<script data-dsh-tavern-helper-dependency="marked" src="/api/dsh-tavern/vendor/runtime-assets/marked/marked.umd.js"><\/script>';
		}

		function tavernHelperScriptDependencies() {
			return '<script data-dsh-tavern-helper-dependency="vue" src="/api/dsh-tavern/vendor/runtime-assets/vue/vue.runtime.global.prod.js"><\/script>'
				+ tavernVueRouterDependency()
				+ '<script data-dsh-tavern-helper-dependency="jquery" src="/api/dsh-tavern/vendor/runtime-assets/jquery/jquery.min.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="lodash" src="/api/dsh-tavern/vendor/runtime-assets/lodash/lodash.min.js"><\/script>'
                + '<script data-dsh-tavern-helper-dependency="marked" src="/api/dsh-tavern/vendor/runtime-assets/marked/marked.umd.js"><\/script>';
		}

		const SILLYTAVERN_CSS_COMPAT = Object.freeze({
			version: "1.18.0",
			revision: "8172dcd0ee672d3cd9a5e5f7af134f91a45cd2b8",
			styles: Object.freeze([
				"webfonts/NotoSans/stylesheet.css",
				"webfonts/NotoSansMono/stylesheet.css",
				"css/fontawesome.min.css",
				"css/solid.min.css",
				"css/brands.min.css",
				"css/jquery-ui.min.css",
				"css/bright.min.css",
				"css/cropper.min.css",
				"css/toastr.min.css",
				"css/select2.min.css",
				"style.css",
				"css/st-tailwind.css",
				"css/rm-groups.css",
				"css/group-avatars.css",
				"css/toggle-dependent.css",
				"css/world-info.css",
				"css/extensions-panel.css",
				"css/select2-overrides.css",
				"css/mobile-styles.css",
				"css/macros.css"
			])
		});

		function sillyTavernCssCompatibilityDependencies() {
			const base = "https://cdn.jsdelivr.net/gh/SillyTavern/SillyTavern@" + SILLYTAVERN_CSS_COMPAT.revision + "/public/";
			const links = SILLYTAVERN_CSS_COMPAT.styles.map(function (path, index) {
				return '<link rel="stylesheet" data-dsh-sillytavern-css-compat="' + SILLYTAVERN_CSS_COMPAT.version + '" data-dsh-sillytavern-css-index="' + index + '" href="' + tavernStaticAssetUrl(base + path) + '">';
			}).join("");
			// Transparent frames use the embedder's color scheme, not ST's pale text/shadow defaults.
			// Keep these as overridable variables so explicit card and user themes still win.
			return links + '<style data-dsh-sillytavern-iframe-adapter>:root{--SmartThemeBodyColor:CanvasText;--shadowWidth:0}html,body{box-sizing:border-box!important;margin:0!important;padding:0!important;width:100%!important;min-width:0!important;max-width:none!important;height:auto!important;min-height:0!important;overflow:visible!important;background:transparent!important}body{position:static!important;display:block!important;color-scheme:inherit}body:before,body:after{pointer-events:none}img,video,svg,canvas{max-width:100%;height:auto}</style>';
		}


		function buildOpeningPreviewDocument(value) {
			const source = String(value || "");
			const content = rewriteTavernStaticMarkup(isHtmlOpening(source)
				? source
				: '<div class="dsh-tavern-greeting-text">' + escapeOpeningPreviewText(source) + '</div>');
			const preserveMixedTextLines = isHtmlOpening(source)
				? '<script data-dsh-preserve-lines>(function(){var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);nodes.forEach(function(node){if(node.nodeValue.indexOf("\\n")<0||!node.nodeValue.trim())return;var parent=node.parentElement;if(!parent||parent.closest("script,style,pre,textarea,code"))return;var span=document.createElement("span");span.className="dsh-tavern-preserve-lines";node.replaceWith(span);span.appendChild(node);});})();</script>'
				: '';
			return '<!doctype html><html><head><meta charset="utf-8">'
				+ '<meta name="viewport" content="width=device-width,initial-scale=1">'
				+ '<meta name="referrer" content="no-referrer">'
				+ '<meta http-equiv="Content-Security-Policy" content="default-src https: http: data: blob:; img-src https: http: data: blob:; media-src https: http: data: blob:; style-src \'unsafe-inline\' https: http:; font-src https: http: data:; script-src \'unsafe-inline\' \'unsafe-eval\' https: http: data: blob:; connect-src https: http: ws: wss: data: blob:; frame-src https: http: data: blob:; form-action https: http:">'
				+ '<base target="_blank">'
				+ '<style>html,body{margin:0;min-height:100%;background:#fff;color:#1f2328;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{box-sizing:border-box;padding:16px}.dsh-tavern-greeting-text,.dsh-tavern-preserve-lines{white-space:pre-wrap;overflow-wrap:anywhere}.dsh-tavern-greeting-text{font-size:14px;line-height:1.7}img,video{max-width:100%;height:auto}</style>'
				+ tavernIconDependencies() + tavernStaticAssetShim() + '</head><body>' + content + preserveMixedTextLines + '</body></html>';
		}

		function installTavernFrameVariableAliases() {
			window.getAllVariables = function () {
				// Read through the live Helper API so context updates and MVU view
				// observation use the same path. Each read already returns a copy.
				// Historical frames must not merge variables from later messages.
				return Object.assign({}, window.getVariables({ type: "chat" }), window.getVariables({ type: "message", message_id: window.getCurrentMessageId() }));
			};
		}

		// @include modules/status-display-refresh.js
		// @include modules/displayed-message.js
        // @include modules/sp-live-surfaces.js
        // @include modules/sp-remote-surface.js
        const tavernSpLiveSurfaces=createTavernSpLiveSurfaces();
		const tavernDisplayedMessages = createTavernDisplayedMessageRegistry({MutationObserver:window.MutationObserver,reportError:error=>tavernErrorHub.report('正文显示改写',error)});
		window.__dshTavernRetrieveDisplayedMessage = (caller,id) => tavernDisplayedMessages.retrieve(caller,id);
		function installTavernStatusRefresh(token, staticDisplay) {
			// A legacy status may render only once. Observe reads, not card names or
			// source patterns; give event handlers and existing 4s polls time to catch up.
			const read = window.getVariables;
			const reads = new Map();
			const subscriptions = new Map();
			let timer = 0, requested = false, writes = false, generation = 0, changed = false;
			window.__dshTavernStatusDisplayReads = () => Array.from(reads.values(), entry => ({option:optionFor(entry),value:entry.value}));
			window.__dshTavernStatusCanApply = entries => !writes && Array.isArray(entries) && entries.length > 0 && entries.every(entry => JSON.stringify(read(entry.option)) === entry.value);
			window.__dshTavernStatusDisplayApplied = function () {
				for (const entry of reads.values()) entry.value = JSON.stringify(read(optionFor(entry)));
				requested = false; changed = false;
			};
			["eventOn", "eventOff"].forEach(function (name) {
				const original = window[name];
				window[name] = function (event, handler) {
					if (event === "mag_variable_update_ended" || event === "MESSAGE_UPDATED") {
						if (!subscriptions.has(event)) subscriptions.set(event, new Set());
						if (name === "eventOn") subscriptions.get(event).add(handler);
						else subscriptions.get(event).delete(handler);
					}
					return original.apply(this, arguments);
				};
			});
			function optionFor(entry) {
				return entry.current ? Object.assign({}, entry.option, { message_id: window.getCurrentMessageId() }) : entry.option;
			}
			window.getVariables = function (option) {
				const normalized = Object.assign({ type: "message" }, option || {});
				const current = normalized.type === "message" && (normalized.message_id == null || normalized.message_id === window.getCurrentMessageId());
				if (current) delete normalized.message_id;
				const result = read.apply(this, arguments);
				const key = JSON.stringify([normalized, current]);
				if (reads.get(key)?.generation !== generation) reads.set(key, { option: normalized, current: current, generation: generation, value: JSON.stringify(result) });
				return result;
			};
			// Reloading a read-only view is safe; never automatically replay Helper
			// mutations from a card that uses its UI as an execution surface.
			["replaceVariables", "updateVariablesWith", "insertVariables", "insertOrAssignVariables", "deleteVariable", "setChatMessages"].forEach(function (name) {
				const original = window[name];
				if (typeof original !== "function") return;
				window[name] = function () { writes = true; return original.apply(this, arguments); };
			});
            function arm() {
                if (!changed || timer || requested || writes) return;
                timer = setTimeout(function () {
                    timer = 0;
                    if (writes || requested || staticDisplay && !window.__dshTavernStaticStatusSafe?.() || document.activeElement?.matches?.('textarea,input:not([type="button"]):not([type="submit"]),[contenteditable="true"]') || Array.from(subscriptions.values()).some(function (handlers) { return handlers.size > 0; })) return;
                    const stale = Array.from(reads.values()).some(function (entry) { return JSON.stringify(read(optionFor(entry))) !== entry.value; });
                    if (!stale) { changed = false; return; }
                    requested = true;
                    parent.postMessage({ type: "dsh-tavern-status-stale", token: token }, "*");
                }, 5000);
            }
            document.addEventListener("focusout", arm, true);
            addEventListener("message", function (event) {
                const data = event && event.data;
                if (event.source !== parent || !data || data.token !== token || data.type !== "dsh-tavern-helper-context-update") return;
                generation++; changed = true; arm();
            });
		}

		// Also used on runtime-report clones: presentation preferences must never become saved card styles.
		function restoreTavernFrameFontStyles(root) {
			const attribute = "data-dsh-tavern-font-original";
			const nodes = Array.from(root.querySelectorAll("[" + attribute + "]"));
			if (root.hasAttribute && root.hasAttribute(attribute)) nodes.unshift(root);
			nodes.forEach(function (node) {
				try {
					const saved = JSON.parse(node.getAttribute(attribute));
					["font-size", "line-height"].forEach(function (name, index) {
						if (node.style.getPropertyValue(name) !== saved.applied[index]) return;
						const original = saved.original[index];
						if (original[0]) node.style.setProperty(name, original[0], original[1]);
						else node.style.removeProperty(name);
					});
					if (!saved.hadStyle && !node.getAttribute("style")) node.removeAttribute("style");
				} catch (_) {}
				node.removeAttribute(attribute);
			});
		}

		function installTavernFrameFonts(token, restore) {
			let fontSize = 14, scheduled = false, disposed = false;
			const observer = new MutationObserver(schedule);
			function observe() { observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style", "class", "hidden"] }); }
			function schedule() {
				if (scheduled || disposed) return;
				scheduled = true;
				requestAnimationFrame(apply);
			}
			function apply() {
				scheduled = false;
				if (disposed || !document.body) return;
				observer.disconnect();
				// Cancel author transitions while restoring/measuring; otherwise computed font
				// sizes can still be the previous scaled frame, which compounds on each update.
				const measurementStyle = document.createElement("style");
				measurementStyle.setAttribute("data-dsh-tavern-font-measure", "");
				measurementStyle.textContent = "*,*::before,*::after{transition:none!important}";
				document.head.appendChild(measurementStyle);
				try {
					restore(document.body);
					const ratio = fontSize / 14;
					if (ratio === 1) return;
					// Measure everything before writing, with our old overrides removed. This prevents
					// inherited em/rem sizes and repeated preference changes from compounding.
					const measured = [document.body].concat(Array.from(document.body.querySelectorAll("*"))).filter(function (node) {
						return node.style && !/^(SCRIPT|STYLE|LINK|META|NOSCRIPT)$/.test(node.tagName) && (!node.closest("svg") || node.tagName.toLowerCase() === "svg");
					}).map(function (node) {
						const text = /^(INPUT|TEXTAREA|SELECT|OPTION)$/.test(node.tagName) || Array.from(node.childNodes).some(function (child) { return child.nodeType === 3 && /\S/.test(child.nodeValue || ""); });
						const style = getComputedStyle(node), factor = text ? ratio : 1;
						return { node: node, size: parseFloat(style.fontSize) * factor, line: parseFloat(style.lineHeight) * factor };
					});
					measured.forEach(function (item) {
						if (!Number.isFinite(item.size) || item.size <= 0) return;
						const node = item.node, names = ["font-size", "line-height"];
						const saved = { hadStyle: node.hasAttribute("style"), original: names.map(function (name) { return [node.style.getPropertyValue(name), node.style.getPropertyPriority(name)]; }), applied: [] };
						node.style.setProperty("font-size", item.size.toFixed(4) + "px", "important");
						if (Number.isFinite(item.line)) node.style.setProperty("line-height", item.line.toFixed(4) + "px", "important");
						saved.applied = names.map(function (name) { return node.style.getPropertyValue(name); });
						node.setAttribute("data-dsh-tavern-font-original", JSON.stringify(saved));
					});
				} finally {
					// Flush the final values before restoring transitions, so the adapter itself
					// does not start another interpolation from the temporary unscaled state.
					void getComputedStyle(document.body).fontSize;
					measurementStyle.remove();
					observe();
				}
			}
			function receive(event) {
				const data = event.data;
				if (event.source !== parent || !data || data.token !== token || data.type !== "dsh-tavern-font-size") return;
                if(Number.isFinite(data.lineHeight)&&data.lineHeight>=1&&data.lineHeight<=3)document.body.style.lineHeight=String(data.lineHeight);
                if(Number.isFinite(data.letterSpacing)&&data.letterSpacing>=-1&&data.letterSpacing<=8)document.body.style.letterSpacing=data.letterSpacing+'px';
				if (data.colorScheme === "light" || data.colorScheme === "dark") document.documentElement.style.colorScheme = data.colorScheme;
				const next = Number(data.fontSize);
				if (!Number.isFinite(next) || next < 8 || next > 48 || next === fontSize) return;
				fontSize = next;
				schedule();
			}
			observe();
			addEventListener("message", receive);
			addEventListener("resize", schedule);
			function loaded(event) { if (event.target === document || event.target?.tagName === "LINK" && event.target.rel === "stylesheet") schedule(); }
			document.addEventListener("load", loaded, true);
			addEventListener("pagehide", function () { disposed = true; observer.disconnect(); removeEventListener("message", receive); removeEventListener("resize", schedule); document.removeEventListener("load", loaded, true); }, { once: true });
		}

		// @include opening-preview.js
		// @include legacy-composer.js
		// @include landing-styles.js
		// @include subagent-catalog-sync.js
		// @include retirement-notices.js
		const tavernRetirementNotices = createTavernRetirementNoticeFeature({ React: React, rpc: rpc, events: window });

		// @include text-colors.js
// @include modules/card-permissions.js
// @include modules/resource-permissions.js
// @include modules/resource-version-panel.js
// @include modules/confirm-dialog.js
// @include modules/picker-dialog.js
// @include modules/attachment-reader.js
// @include modules/message-visibility.js
        // @include modules/confirmation-actions.js
// @include modules/frame-assets.js

		// Like SillyTavern's /send, resolve identity macros before the opening line
		// becomes the player's message. (upstream 926a8529)
		function substituteTavernIdentityMacros(value, context) {
			return String(value || "")
				.replace(/{{\s*user\s*}}/gi, String(context.playerName || "你"))
				.replace(/{{\s*char\s*}}/gi, String(context.characterName || context.character?.name || "角色"));
		}

		// @include modules/frame-touch-scroll.js
		// Z98 (user 2026-10-09: 甲): a dialog a card opens over its whole message frame, such as
		// 轮回战场's start confirmation (.modal-overlay, fixed, inset 0). A fixed element covering
		// nearly all of the frame's viewport under its centre or upper middle counts.
		// Serialized into the frame's reporter, so it uses only its arguments.
		function tavernFrameOverlayOpen(doc, win) {
			var width = Number(win && win.innerWidth), height = Number(win && win.innerHeight);
			if (!(width > 0 && height > 0) || !doc || typeof doc.elementFromPoint !== "function" || typeof win.getComputedStyle !== "function") return false;
			var points = [0.5, 0.2];
			for (var i = 0; i < points.length; i += 1) {
				for (var node = doc.elementFromPoint(width / 2, height * points[i]); node && node !== doc.documentElement && node !== doc.body; node = node.parentElement) {
					var style = win.getComputedStyle(node);
					if (!style || style.position !== "fixed" || typeof node.getBoundingClientRect !== "function") continue;
					var rect = node.getBoundingClientRect();
					if (rect.width >= width * 0.9 && rect.height >= height * 0.9 && rect.left <= width * 0.1 && rect.top <= height * 0.1 && rect.left + rect.width >= width * 0.9 && rect.top + rect.height >= height * 0.9) return true;
				}
			}
			return false;
		}
		// Trusted cards can replace their entire document, removing every injected reporter.
		// Keep this observer in the host and bind it again after each frame load. Inspect only
		// after a real player action; ordinary script updates must not pull the chat around.
		function observeTrustedTavernFrameOverlay(host, node, onOpen) {
			let stopped = false, release = function () {};
			function bind() {
				release(); release = function () {};
				if (stopped) return;
				try {
					const doc = node.contentDocument, view = node.contentWindow;
					if (!doc || !doc.documentElement || typeof doc.addEventListener !== "function" || typeof host.MutationObserver !== "function") return;
					let active = true, queued = null, actedAt = -Infinity;
					let overlay = tavernFrameOverlayOpen(doc, view);
					const request = typeof host.requestAnimationFrame === "function" ? host.requestAnimationFrame.bind(host) : function (fn) { return host.setTimeout(fn, 0); };
					const cancel = typeof host.cancelAnimationFrame === "function" ? host.cancelAnimationFrame.bind(host) : host.clearTimeout.bind(host);
					function recent() { return Date.now() - actedAt < 3000; }
					function check() {
						queued = null;
						if (!active || stopped || !recent()) return;
						try {
							if (node.contentDocument !== doc) return;
							const open = tavernFrameOverlayOpen(doc, view);
							if (open && !overlay) onOpen();
							overlay = open;
						} catch (_) {}
					}
					function schedule() { if (active && recent() && queued === null) queued = request(check); }
					function acted(event) {
						if (!event.isTrusted) return;
						// Capture the state before the card's click/key handler changes its DOM.
						overlay = tavernFrameOverlayOpen(doc, view);
						actedAt = Date.now(); schedule();
					}
					const observer = new host.MutationObserver(schedule);
					observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open"] });
					doc.addEventListener("pointerdown", acted, true); doc.addEventListener("keydown", acted, true);
					doc.addEventListener("transitionend", schedule, true); doc.addEventListener("animationend", schedule, true);
					release = function () {
						active = false; observer.disconnect(); if (queued !== null) cancel(queued);
						doc.removeEventListener("pointerdown", acted, true); doc.removeEventListener("keydown", acted, true);
						doc.removeEventListener("transitionend", schedule, true); doc.removeEventListener("animationend", schedule, true);
					};
				} catch (_) { /* A cross-origin frame keeps its own authenticated reporter. */ }
			}
			node.addEventListener?.("load", bind); bind();
			return function () { stopped = true; node.removeEventListener?.("load", bind); release(); };
		}
		// Z96: a card's opening start reads MVU data and merges its form into it. MVU's initial
		// variables are there once a message has stat_data + schema (the host's MVU data test),
		// or never needed when this game runs without MVU or with its settlement switched off.
		// Shared by message frames and script frames (serialized into both).
		function tavernMvuOpeningReady(state) {
			if (!state || state.mvuEnabled !== true || state.mvuSettlementPaused === true) return true;
			return (Array.isArray(state.messages) ? state.messages : []).some(function (message) {
				const value = message && message.variables;
				return Boolean(value && typeof value === "object" && !Array.isArray(value) && value.stat_data !== undefined && value.schema !== undefined);
			});
		}
		// @include modules/frame-measurement.js
		// Which floor's variables a Helper reader gets for floor `id`. Floors at the end
		// of the chat that have no variables of their own yet (the reply is still being
		// generated, or it failed or was cancelled before it was saved) read the latest
		// floor that has them: the values the new floor starts from once it is saved.
		// Every other floor reads its own, even when they are empty.
		function tavernHelperVariablesFloor(messages, id) {
		    const rows = Array.isArray(messages) ? messages : [];
		    function own(row) {
		        if (!row || row.stub === true) return false;
		        if (Array.isArray(row.swipes_data)) return row.swipes_data[Math.max(0, Number(row.swipe_id) || 0)] !== undefined;
		        return Boolean(row.variables) && typeof row.variables === 'object' && Object.keys(row.variables).length > 0;
		    }
		    if (!Number.isInteger(id) || id < 0 || id >= rows.length || own(rows[id])) return id;
		    for (let next = id + 1; next < rows.length; next++) if (own(rows[next])) return id;
		    for (let previous = id - 1; previous >= 0; previous--) {
		        const row = rows[previous];
		        if (!row || row.stub === true) return id;
		        if (own(row)) return previous;
		    }
		    return id;
		}

		function buildTavernFrameDocument(input) {
			input = Object.assign({},input,{assetAccess:input.assetAccess || input.helperContext?.assetAccess || input.openingPreview?.assetAccess});
			if (input && input.trustedCardMode !== true && input.helperContext && input.contextProjected !== true) input = Object.assign({},input,{helperContext:projectTavernScriptContext(input.helperContext,['__dsh_message__'],{})});
			const html = scopeTavernAssetText(rewriteTavernStaticMarkup(String(input && (input.content !== undefined ? input.content : input.html) || "")),input.assetAccess || input.helperContext?.assetAccess);
			const token = JSON.stringify(String(input && input.token || "")).replace(/</g, "\\u003c");
			const helperContext = input.contextFromParent ? 'window.__dshMessageContext' : JSON.stringify(input && input.helperContext || null).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
			const helperTurn = Math.max(0, Number(input && input.turn) || 0);
			const preparationRuntime = input && input.openingPreview && input.openingPreview.runtime
				? buildTavernHelperScriptParts({ token: input.token, context: input.openingPreview.runtime.context, scripts: input.openingPreview.runtime.scripts, previewScope: true,assetAccess:input.assetAccess }) : null;
			// Keep author markup intact: only insert the readiness gate into real inline
			// module tags, skipping comments, attributes and raw-text element contents.
			function deferInlineModules(source) {
				const tags = /<!--(?:>|->|[\s\S]*?(?:--!?>|$))|<![^>]*>|<\?[^>]*>|<(\/?)([a-z][a-z0-9:-]*)(?=[\t\n\f\r />])(?:[^"'>]|"[^"]*"|'[^']*')*>/gi;
				let output = '', copied = 0, tag;
				while ((tag = tags.exec(source))) {
					if (!tag[2] || tag[1]) continue;
					const name = tag[2].toLowerCase();
					if (name === 'plaintext') break;
					if (name === 'script') {
						const attributes = new Map();
						const pattern = /([^\t\n\f\r />=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/g;
						const raw = tag[0].slice(1 + tag[2].length, -1);
						let attribute;
						while ((attribute = pattern.exec(raw))) {
							const key = attribute[1].toLowerCase();
							if (!attributes.has(key)) attributes.set(key, attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
						}
						const type = (attributes.get('type') || '').replace(/&#(x[\da-f]+|\d+);?/gi, (_, code) => {
							const value = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code);
							return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '\ufffd';
						});
						if (type.toLowerCase() === 'module' && !attributes.has('src')) {
							output += source.slice(copied, tags.lastIndex) + '\nawait window.__dshTavernHelperReady;\n';
							copied = tags.lastIndex;
						}
					}
					if (/^(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)$/.test(name)) {
						const closing = new RegExp('</' + name + '(?=[\\t\\n\\f\\r />])', 'gi');
						closing.lastIndex = tags.lastIndex;
						const end = closing.exec(source);
						tags.lastIndex = end ? end.index : source.length;
					}
				}
				return output + source.slice(copied);
			}
			const authorHtml = input.helperContext || preparationRuntime ? deferInlineModules(html) : html;
			const helperDependencies = input && (input.helperContext || input.openingPreview) ? tavernHelperMessageDependencies() : sillyTavernCssCompatibilityDependencies() + (/<script\b/i.test(html) ? tavernHelperMessageDependencies() : "");
			const storageShim = input.helperContext && !input.openingPreview ? '<script data-dsh-tavern-storage>('+installTavernMessageStorage.toString()+')('+JSON.stringify(input.token)+','+JSON.stringify({lifecycleRevision:input.helperContext.lifecycleRevision,scriptStorage:input.helperContext.scriptStorage}).replace(/</g,'\\u003c')+','+installTavernScriptStorage.toString()+');<\/script>' : '<script data-dsh-tavern-storage>(function(){try{void window.localStorage;return;}catch(e){}var values=Object.create(null),keys=[];var storage={getItem:function(key){key=String(key);return Object.prototype.hasOwnProperty.call(values,key)?values[key]:null;},setItem:function(key,value){key=String(key);if(!Object.prototype.hasOwnProperty.call(values,key))keys.push(key);values[key]=String(value);},removeItem:function(key){key=String(key);if(!Object.prototype.hasOwnProperty.call(values,key))return;delete values[key];keys.splice(keys.indexOf(key),1);},clear:function(){values=Object.create(null);keys=[];},key:function(index){index=Number(index);return index>=0&&index<keys.length?keys[index]:null;}};Object.defineProperty(storage,"length",{enumerable:true,get:function(){return keys.length;}});try{Object.defineProperty(window,"localStorage",{configurable:true,enumerable:true,value:storage});}catch(e){}})();<\/script>';
			// waitGlobalInitialized("Mvu") holds until this frame's context has MVU's initial variables
			// (tavernMvuOpeningReady), as a card's opening start reads and merges them; rejecting would
			// make the card skip its writes. The message says why while it holds; a trusted card waiting
			// through the host facade announces it on this frame too (Z96).
			const helperShim = input && input.helperContext ? '<script data-dsh-tavern-helper>(function(){var token=' + token + ',state=' + helperContext + ',turn=' + helperTurn + ',nextId=1,pending=Object.create(null),listeners=Object.create(null),mvuWaiters=[],mvuNotices=0;var mvuOpeningData=' + tavernMvuOpeningReady.toString() + ';var applyContextUpdate=' + applyTavernHelperContextUpdate.toString() + ';window.__dshTavernArtifactOwner=token;if(window.Vue)Object.assign(window,window.Vue);window.errorCatched=function(factory){return function(){try{return factory.apply(this,arguments);}catch(error){console.error(error);return {};}};};function copy(value){try{return structuredClone(value);}catch(e){return JSON.parse(JSON.stringify(value));}}function lastId(){return Math.max(-1,(state.messages||[]).length-1);}function normalizeId(value){var id=Number(value);if(!Number.isFinite(id))id=lastId();if(id<0)id=(state.messages||[]).length+id;return Math.max(0,Math.min(lastId(),id));}function currentId(){var mapped=state.turnMessageIds&&state.turnMessageIds[String(turn)];return mapped===undefined?lastId():normalizeId(mapped);}function syncFrameName(){var id=currentId();window.name=id>=0?"TH-message--"+id+"--"+token:"";}function selectedVariables(id){var messages=state.messages||[],message=messages[(' + tavernHelperVariablesFloor.toString() + ')(messages,id)];return copy(message&&message.variables&&typeof message.variables==="object"?message.variables:{});}function messagesFor(target,options){var all=state.messages||[],items=[];if(target===undefined||target===null)items=[all[currentId()]];else if(typeof target==="string"&&target.indexOf("-")>=0){var value=target.replace(/{{\\s*lastMessageId\\s*}}/gi,String(lastId())),parts=value.split("-"),from=normalizeId(parts[0]),to=normalizeId(parts[1]);for(var i=Math.min(from,to);i<=Math.max(from,to);i+=1)items.push(all[i]);}else items=[all[normalizeId(target)]];items=items.filter(Boolean);if(options&&options.role&&options.role!=="all")items=items.filter(function(item){return item.role===options.role;});return copy(items);}function call(method,args){addEventListener("message",receiveHelper);return new Promise(function(resolve,reject){var requestId=String(nextId++);pending[requestId]={resolve:resolve,reject:reject};parent.postMessage({type:"dsh-tavern-helper-call",token:token,requestId:requestId,method:method,args:copy(args||{})},"*");});}window.__dshMessageCall=call;function optionOf(option){var value=option&&typeof option==="object"?copy(option):{type:"message"};if(!value.type)value.type="message";if(value.type==="message"){if(value.message_id===undefined||value.message_id===null)value.message_id=currentId();else if(value.message_id==="latest")value.message_id=lastId();else if(Number.isInteger(Number(value.message_id))&&Number(value.message_id)<0){var absolute=(state.messages||[]).length+Number(value.message_id);if(absolute>=0)value.message_id=absolute;}}return value;}function localReplace(variables,option){option=optionOf(option);if(option.type==="chat")state.chatVariables=copy(variables);else if(option.type==="character")state.characterVariables=copy(variables);else if(option.type==="global")state.globalVariables=copy(variables);else{var message=state.messages[normalizeId(option.message_id)];if(message){message.variables=copy(variables);if(Array.isArray(message.swipes_data))message.swipes_data[message.swipe_id||0]=copy(variables);}}}function localSetMessages(patches){(patches||[]).forEach(function(patch){var message=state.messages[normalizeId(patch.message_id)];if(!message)return;if(patch.swipe_id!==undefined){message.swipe_id=Math.max(0,Math.min((message.swipes||[]).length-1,Number(patch.swipe_id)||0));message.message=(message.swipes||[])[message.swipe_id]||message.message;}if(patch.message!==undefined){message.message=String(patch.message);if(Array.isArray(message.swipes))message.swipes[message.swipe_id||0]=message.message;}if(patch.data!==undefined){message.variables=copy(patch.data||{});if(Array.isArray(message.swipes_data))message.swipes_data[message.swipe_id||0]=copy(patch.data||{});}});}function helperContextIsCurrent(incoming){return !incoming||((!incoming.chatId||!state.chatId||incoming.chatId===state.chatId)&&Number(incoming.lifecycleRevision||0)>=Number(state.lifecycleRevision||0)&&(incoming.stateRevision===undefined||state.stateRevision===undefined||Number(incoming.stateRevision)>=Number(state.stateRevision)));}function receiveHelper(event){var data=event&&event.data;if(event.source!==parent||!data||data.token!==token)return;if(data.type==="dsh-tavern-helper-context-update"){var previous=copy(state),applied;try{applied=applyContextUpdate(state,data.update);}catch(error){parent.postMessage({type:"dsh-tavern-helper-context-request",token:token},"*");return;}state=applied.context;if(Number.isFinite(Number(applied.turn)))turn=Math.max(0,Number(applied.turn));syncFrameName();releaseMvuWaiters();Promise.resolve().then(async function(){var names=Array.isArray(applied.events)?applied.events:[];for(var index=0;index<names.length;index+=1){var name=names[index];if(window.Mvu&&name===window.Mvu.events.VARIABLE_UPDATE_ENDED)await window.eventEmit(name,selectedVariables(currentId()),previous);else await window.eventEmit(name,currentId());}}).catch(function(error){console.error(error);});return;}if(data.type!=="dsh-tavern-helper-response")return;var task=pending[data.requestId];if(!task)return;delete pending[data.requestId];if(data.ok){if(data.result&&data.result.context&&helperContextIsCurrent(data.result.context))state=data.result.context;syncFrameName();releaseMvuWaiters();task.resolve(data.result);}else task.reject(new Error(String(data.error||"Helper 调用失败")));}addEventListener("message",receiveHelper);syncFrameName();window.getCurrentMessageId=currentId;window.getLastMessageId=lastId;window.getChatMessages=messagesFor;window.getCurrentCharacterName=function(){return String(state.characterName||state.character&&state.character.name||"");};window.getVariables=function(option){option=optionOf(option);if(option.type==="chat")return copy(state.chatVariables||{});if(option.type==="character")return copy(state.characterVariables||{});if(option.type==="global")return copy(state.globalVariables||{});return selectedVariables(normalizeId(option.message_id));};function saveVariableChange(plain,option,before,mode){var row=option.type==="message"&&state.messages[normalizeId(option.message_id)],expected=row?copy(row.variables||{}):before,swipes=row&&Array.isArray(row.swipes_data)&&row.swipes_data[row.swipe_id||0]===undefined?row.swipes_data.slice():null;plain=copy(plain);localReplace(plain,option);var task=call("updateTavernHelperVariables",{option:option,variables:plain,expectedVariables:copy(expected),mutationMode:mode}).then(function(result){if(result&&result.stale)throw new Error("聊天已变化，变量未保存");var saved=result&&result.variables!==undefined?result.variables:plain;if(helperContextIsCurrent(result&&result.context))localReplace(saved,option);return copy(saved);}).catch(function(error){if((!row||state.messages[normalizeId(option.message_id)]===row)&&JSON.stringify(window.getVariables(option))===JSON.stringify(plain)){localReplace(expected,option);if(swipes)row.swipes_data=swipes;}throw error;});task.catch(function(error){console.error(error);});return task;}window.replaceVariables=function(variables,option){option=optionOf(option);return saveVariableChange(variables||{},option,window.getVariables(option),"replace");};window.insertOrAssignVariables=function(variables,option){option=optionOf(option);var before=window.getVariables(option);return saveVariableChange(window._.mergeWith({},before,copy(variables||{}),function(left,right){return Array.isArray(right)?right:undefined;}),option,before,"patch");};window.insertVariables=function(variables,option){option=optionOf(option);var before=window.getVariables(option);return saveVariableChange(window._.mergeWith({},copy(variables||{}),before,function(left,right){return Array.isArray(right)?right:undefined;}),option,before,"patch");};window.updateVariablesWith=async function(updater,option){if(typeof updater!=="function")throw new TypeError("变量更新器必须是函数");option=optionOf(option);var before=window.getVariables(option),draft=copy(before),next=await updater(draft);return await saveVariableChange(next===undefined?draft:next,option,before,"patch");};window.setChatMessages=async function(patches){var plain=copy(patches||[]);localSetMessages(plain);var result=await call("updateTavernHelperMessages",{messages:plain});return result;};window.retrieveDisplayedMessage=function(messageId){var nodes=[];if(' + JSON.stringify(input.trustedCardMode === true) + '&&typeof parent.__dshTavernRetrieveDisplayedMessage==="function")nodes=Array.from(parent.__dshTavernRetrieveDisplayedMessage(window,Number(messageId)));return nodes.length?window.jQuery(nodes):normalizeId(messageId)===currentId()?window.jQuery(document.body):window.jQuery();};window.toastr={success:function(message){console.info(String(message));},info:function(message){console.info(String(message));},warning:function(message){console.warn(String(message));},error:function(message){console.error(String(message));}};window.eventOn=function(name,handler){(listeners[name]||(listeners[name]=new Set())).add(handler);return handler;};window.eventOff=function(name,handler){if(listeners[name])listeners[name].delete(handler);};window.eventEmit=async function(name){var args=Array.prototype.slice.call(arguments,1),items=listeners[name]?Array.from(listeners[name]):[];for(var i=0;i<items.length;i+=1)await items[i].apply(null,args);};window.tavern_events={MESSAGE_SENT:"MESSAGE_SENT",MESSAGE_RECEIVED:"MESSAGE_RECEIVED",MESSAGE_UPDATED:"MESSAGE_UPDATED",MESSAGE_SWIPED:"MESSAGE_SWIPED",MESSAGE_DELETED:"MESSAGE_DELETED",MESSAGE_EDITED:"MESSAGE_EDITED"};if(state.mvuEnabled!==false)window.Mvu={events:{VARIABLE_INITIALIZED:"mag_variable_initialized",VARIABLE_UPDATE_STARTED:"mag_variable_update_started",COMMAND_PARSED:"mag_command_parsed",VARIABLE_UPDATE_ENDED:"mag_variable_update_ended",BEFORE_MESSAGE_UPDATE:"mag_before_message_update"},getMvuData:function(option){return window.getVariables(option);},replaceMvuData:async function(value,option){await window.updateVariablesWith(function(){return value;},option);return copy(value);},parseMessage:async function(){throw new Error("当前兼容层尚未开放 iframe 内手动 MVU 重算");}};function mvuOpeningReady(){return mvuOpeningData(state);}function announceMvuWait(delta){var before=mvuNotices;mvuNotices=Math.max(0,mvuNotices+delta);if((before>0)!==(mvuNotices>0))parent.postMessage({type:"dsh-tavern-mvu-opening-wait",token:token,waiting:mvuNotices>0},"*");}window.__dshTavernAnnounceMvuWait=function(waiting){announceMvuWait(waiting===true?1:-1);};function releaseMvuWaiters(){if(!mvuWaiters.length||!mvuOpeningReady())return;var waiting=mvuWaiters;mvuWaiters=[];waiting.forEach(function(resolve){resolve();});}window.waitGlobalInitialized=async function(name){if(name!=="Mvu")return window[name];if(!mvuOpeningReady()){announceMvuWait(1);try{await new Promise(function(resolve){mvuWaiters.push(resolve);});}finally{announceMvuWait(-1);}}return window.Mvu;};var ready=Promise.all([import("/api/dsh-tavern/vendor/runtime-assets/zod/index.mjs"),import("/api/dsh-tavern/vendor/runtime-assets/yaml/index.mjs")]).then(function(modules){window.z=modules[0];window.YAML=modules[1];return true;});window.__dshTavernHelperReady=ready;if(window.jQuery&&window.jQuery.fn&&window.jQuery.fn.load&&!window.jQuery.fn.__dshDeferred){var original=window.jQuery.fn.load;var deferred=function(){var self=this,args=arguments;ready.then(function(){original.apply(self,args);});return self;};deferred.__dshDeferred=true;window.jQuery.fn.load=deferred;}})();<\/script>' : '';
			const interactiveHelperShim = input && input.helperContext ? '<script data-dsh-tavern-interactive-helper>(function(){var token=' + token + ',nextId=1,pending=Object.create(null);function copy(value){try{return structuredClone(value);}catch(e){return JSON.parse(JSON.stringify(value));}}function call(method,args){return window.__dshMessageCall(method,args);}var books=(' + createTavernWorldbookTransfer.toString() + ')({call:call});function payload(entries){if(!Array.isArray(entries))throw new TypeError("世界书条目必须是数组");return copy(entries).map(function(entry){delete entry.uid;return entry;});}async function fresh(name){var result=await books.read(String(name||""));return copy(result&&result.worldbook&&result.worldbook.entries||[]);}async function replace(name,entries,expectedEntries,receipt){var result=await books.writeEntries(String(name||""),copy(entries),copy(expectedEntries));return receipt?result:copy(result&&result.worldbook&&result.worldbook.entries||[]);}window.getWorldbook=async function(name){return await fresh(name);};window.updateWorldbookWith=async function(name,updater){if(typeof updater!=="function")throw new TypeError("世界书更新器必须是函数");var current=await fresh(name),draft=copy(current),next=await updater(draft);return await replace(name,next===undefined?draft:next,current);};window.createWorldbookEntries=async function(name,entries){var additions=payload(entries),current=await fresh(name),result=await replace(name,current.concat(additions),current,true),worldbook=copy(result.worldbook.entries||[]),created=new Set(result.createdUids||[]);return{worldbook:worldbook,new_entries:worldbook.filter(function(entry){return created.has(entry.uid);})};};window.deleteWorldbookEntries=async function(name,predicate){if(typeof predicate!=="function")throw new TypeError("世界书删除条件必须是函数");var deleted=[];var worldbook=await window.updateWorldbookWith(name,function(current){return current.filter(function(entry){if(!predicate(copy(entry)))return true;deleted.push(copy(entry));return false;});});return{worldbook:worldbook,deleted_entries:deleted};};window.generateRaw=function(config){return call("generateTavernHelperRaw",{config:copy(config)}).then(function(result){return result.text;});};window.createChatMessages=async function(messages,option){var result=await call("createTavernHelperMessages",{messages:copy(Array.isArray(messages)?messages:[]),option:copy(option&&typeof option==="object"?option:{})});if(result&&result.stale)throw new Error("聊天已变化，消息未创建");};(' + orderTavernMessageFloorWrites.toString() + ')(window);(' + installTavernSlash.toString() + ')({window:window,call:call,syntax:(' + createTavernSlashSyntax.toString() + ')(),assertSlash:' + assertTavernFrameSlash.toString() + ',trusted:' + JSON.stringify(input.trustedCardMode === true) + '});var worldbook=' + JSON.stringify(input.helperContext.worldbook ? {name:input.helperContext.worldbook.name} : null).replace(/</g, '\\u003c') + ';window.getCharWorldbookNames=function(){return {primary:worldbook&&worldbook.name||null,additional:[]};};window.getWorldbookNames=function(){return worldbook&&worldbook.name?[worldbook.name]:[];};window.TavernHelper=window.TavernHelper||{};["getCurrentCharacterName","getVariables","replaceVariables","insertOrAssignVariables","insertVariables","updateVariablesWith","generateRaw","createChatMessages","getWorldbook","getCharWorldbookNames","getWorldbookNames","updateWorldbookWith","createWorldbookEntries","deleteWorldbookEntries"].forEach(function(name){Object.defineProperty(window.TavernHelper,name,{enumerable:true,configurable:true,get:function(){return window[name];},set:function(value){window[name]=value;}});});})();<\/script>' : '';
			const mvuViewObservationShim = input && input.helperContext && input.observeMvuView !== false ? '<script data-dsh-tavern-mvu-view-observer>(function(){var token=' + token + ',reported=false;function report(){if(reported)return;reported=true;window.__dshTavernMvuViewUsed=true;parent.postMessage({type:"dsh-tavern-mvu-view-used",token:token,mvuViewUsed:true},"*");}var getMvuData=window.Mvu&&window.Mvu.getMvuData;if(typeof getMvuData==="function")window.Mvu.getMvuData=function(){report();return getMvuData.apply(window.Mvu,arguments);};var getVariables=window.getVariables;if(typeof getVariables==="function")window.getVariables=function(){report();return getVariables.apply(window,arguments);};})();<\/script>' : '';
			const runtimeReporter = input && input.runtimeReporting === false ? '' : '<script data-dsh-tavern-frame>(function(){var token=' + token + ';var captureDom=' + JSON.stringify(!(input && input.persistent === true)) + ';var logs=[],network=[],errors=[],timer=0;function trim(list){if(list.length>100)list.splice(0,list.length-100);}function value(input,depth){if(depth>3)return "[深度已截断]";if(input===null||input===undefined||typeof input==="boolean"||typeof input==="number"||typeof input==="string")return typeof input==="string"&&input.length>4000?input.slice(0,4000)+"…[已截断]":input;try{if(input instanceof Error)return {name:String(input.name),message:String(input.message).slice(0,4000),stack:String(input.stack||"").slice(0,4000)};if(Array.isArray(input))return input.slice(0,30).map(function(item){return value(item,depth+1);});if(typeof input==="object"){var out={};Object.keys(input).slice(0,30).forEach(function(key){out[key]=value(input[key],depth+1);});return out;}}catch(e){}return String(input);}function cleanUrl(input){try{var parsed=new URL(String(input),location.href);return parsed.protocol+"//"+parsed.host+parsed.pathname;}catch(e){return String(input||"").split(/[?#]/)[0].slice(0,1000);}}function send(){timer=0;var dom="";try{if(captureDom&&document.body){var copy=document.body.cloneNode(true);Array.prototype.forEach.call(copy.querySelectorAll("script[data-dsh-tavern-frame],script[data-dsh-tavern-storage],script[data-dsh-tavern-layout]"),function(node){node.remove();});dom=copy.innerHTML;}}catch(e){}if(dom.length>100000)dom=dom.slice(0,100000)+"<!-- 已截断 -->";parent.postMessage({type:"dsh-tavern-frame-runtime",token:token,runtime:{capturedAt:Date.now(),dom:dom,console:logs.slice(),network:network.slice(),errors:errors.slice()}} ,"*");}function schedule(){if(timer)return;timer=setTimeout(send,350);}["log","info","warn","error"].forEach(function(level){var original=console[level];console[level]=function(){logs.push({at:Date.now(),level:level,args:Array.prototype.map.call(arguments,function(item){return value(item,0);})});trim(logs);schedule();return original&&original.apply(console,arguments);};});addEventListener("error",function(event){var target=event.target;if(target&&target!==window){errors.push({at:Date.now(),kind:"resource",tag:String(target.tagName||""),url:cleanUrl(target.src||target.href||"")});}else errors.push({at:Date.now(),kind:"error",message:String(event.message||""),source:cleanUrl(event.filename||""),line:Number(event.lineno)||0,column:Number(event.colno)||0});trim(errors);schedule();},true);addEventListener("unhandledrejection",function(event){errors.push({at:Date.now(),kind:"unhandledrejection",message:String(event.reason&&event.reason.message||event.reason||"")});trim(errors);schedule();});if(typeof window.fetch==="function"){var nativeFetch=window.fetch;window.fetch=function(input,init){var started=Date.now(),method=String(init&&init.method||"GET").toUpperCase(),url=cleanUrl(input&&input.url||input);return nativeFetch.apply(this,arguments).then(function(response){network.push({at:started,kind:"fetch",method:method,url:url,status:Number(response.status)||0,durationMs:Date.now()-started});trim(network);if(!response.ok)schedule();return response;},function(error){network.push({at:started,kind:"fetch",method:method,url:url,failed:true,durationMs:Date.now()-started,error:String(error&&error.message||error)});trim(network);schedule();throw error;});};}if(typeof XMLHttpRequest==="function"){var nativeOpen=XMLHttpRequest.prototype.open,nativeSend=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.open=function(method,url){this.__dshRequest={started:0,method:String(method||"GET").toUpperCase(),url:cleanUrl(url)};return nativeOpen.apply(this,arguments);};XMLHttpRequest.prototype.send=function(){var request=this.__dshRequest||{method:"GET",url:""};request.started=Date.now();this.addEventListener("loadend",function(){network.push({at:request.started,kind:"xhr",method:request.method,url:request.url,status:Number(this.status)||0,durationMs:Date.now()-request.started});trim(network);if(Number(this.status)>=400)schedule();});return nativeSend.apply(this,arguments);};}addEventListener("load",schedule);schedule();})();<\/script>';
			const reporter = '<script data-dsh-tavern-frame>(' + installTavernFrameMeasurement.toString() + ')(' + token + ',' + tavernFrameOverlayOpen.toString() + ');<\/script>';
			const readyReporter = '<script data-dsh-tavern-frame-ready>(function(){var token=' + token + ',armed=false,timer=0,reported=false;function report(){timer=0;if(reported)return;reported=true;var finish=function(){parent.postMessage({type:"dsh-tavern-frame-ready",token:token},"*");};if(typeof requestAnimationFrame==="function")requestAnimationFrame(function(){requestAnimationFrame(finish);});else setTimeout(finish,0);}function schedule(){if(!armed||reported)return;if(timer)clearTimeout(timer);timer=setTimeout(report,240);}new MutationObserver(schedule).observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});addEventListener("load",schedule);Promise.resolve(window.__dshTavernHelperReady).catch(function(){return false;}).then(function(){armed=true;schedule();});})();<\/script>';
            const activityReporter='<script data-dsh-tavern-frame-activity>(function(){var sent=false;function preserve(event){if(sent||!event.isTrusted)return;var target=event.target;if(event.type!=="play"&&!(target&&target.matches&&target.matches("input,textarea,select,[contenteditable]")))return;sent=true;parent.postMessage({type:"dsh-tavern-frame-stateful",token:'+token+'},"*");}addEventListener("input",preserve,true);addEventListener("change",preserve,true);addEventListener("play",preserve,true);})();<\/script>';
			const layoutNormalizer = '<script data-dsh-tavern-layout>(function(){if(!document.body)return;Array.prototype.slice.call(document.body.childNodes).forEach(function(node){var value=String(node.nodeValue||"");if(node.nodeType===3&&!/\\S/.test(value)&&/[\\r\\n]/.test(value))node.nodeValue="";});})();<\/script>';
			const fontRuntime = '<script data-dsh-tavern-font-runtime>(' + installTavernFrameFonts.toString() + ')(' + token + ',' + restoreTavernFrameFontStyles.toString() + ');<\/script>';
            const textColorRuntime = '<script data-dsh-tavern-text-colors>(function(){const colors=(' + installTavernTextColors.toString() + ')(document.body,{enabled:false},' + findTavernQuoteRanges.toString() + ');addEventListener("message",function(event){const data=event.data;if(event.source===parent&&data&&data.token===' + token + '&&(data.type==="dsh-tavern-text-colors"||data.type==="dsh-tavern-font-size")){colors.setColors(data.textColorOverrides);if(data.colorScheme==="light"||data.colorScheme==="dark")document.documentElement.style.colorScheme=data.colorScheme;colors.setEnabled(data.type==="dsh-tavern-font-size"?data.textColorsEnabled:data.enabled);}});addEventListener("pagehide",()=>colors.dispose(),{once:true});})();<\/script>';
			const cleanRuntimeReporter = runtimeReporter.replace('dom=copy.innerHTML;', '(' + restoreTavernFrameFontStyles.toString() + ')(copy);Array.from(copy.querySelectorAll("script[data-dsh-tavern-font-runtime],script[data-dsh-tavern-text-colors],script[data-dsh-tavern-frame-activity]")).forEach(function(node){node.remove();});dom=copy.innerHTML;');
			const frameHtml = '<!doctype html><html><head><meta charset="utf-8">'
				+ '<meta name="viewport" content="width=device-width,initial-scale=1">'
				+ '<meta name="referrer" content="no-referrer">'
				+ tavernFrameCsp(input) + tavernFrameAssetBootstrap(input.assetAccess)
				+ '<style>:root{color-scheme:' + (input && /^(light|dark)$/.test(input.colorScheme) ? input.colorScheme : 'light dark') + '}html,body{box-sizing:border-box;margin:0;min-height:0;background:transparent;color:CanvasText;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:16px;line-height:1.75}body{padding:0 1px;overflow-wrap:anywhere;white-space:pre-wrap}html[data-dsh-tavern-scroll]{overflow-y:auto!important}html[data-dsh-tavern-scroll] body{overflow-y:visible!important}body>*{white-space:normal}maintext{display:block;white-space:pre-wrap;overflow-wrap:anywhere}.dsh-tavern-plain-text{white-space:pre-wrap;overflow-wrap:anywhere}*,*:before,*:after{box-sizing:border-box}img,video,svg,canvas{max-width:100%;height:auto}pre{max-width:100%;overflow:auto;white-space:pre-wrap}table{max-width:100%;border-collapse:collapse}a{color:LinkText}</style>' + (preparationRuntime ? preparationRuntime.head : helperDependencies) + tavernStaticAssetShim() + storageShim + helperShim + interactiveHelperShim + mvuViewObservationShim + cleanRuntimeReporter
				+ (input && input.helperContext && input.helperContext.openingHost ? '<script data-dsh-tavern-session-opening>(' + installSessionOpeningBridge.toString() + ')(' + token + ',' + (input.contextFromParent ? 'Object.assign({},window.__dshMessageContext.openingHost,{extensionSettings:window.__dshMessageContext.extensionSettings||{}})' : JSON.stringify(Object.assign({}, input.helperContext.openingHost, { extensionSettings: input.helperContext.extensionSettings || {} })).replace(/</g, '\\u003c')) + ');<\/script>' : '')
				+ (input && input.helperContext ? '<script data-dsh-tavern-frame-variable-aliases>(' + installTavernFrameVariableAliases.toString() + ')();<\/script>' : '')
				+ (input && input.refreshLegacyStatus ? '<script data-dsh-tavern-static-status>(' + installTavernStaticStatusDisplay.toString() + ')(' + token + ',' + JSON.stringify(input.staticStatusCandidate === true) + ');<\/script>' : '')
				+ (input && input.helperContext && input.persistent === true && (input.preserveInstance !== true || input.refreshLegacyStatus) ? '<script data-dsh-tavern-status-refresh>(' + installTavernStatusRefresh.toString() + ')(' + token + ',' + JSON.stringify(input.refreshLegacyStatus === true) + ');<\/script>' : '')
				+ (input && input.openingPreview ? '<script data-dsh-tavern-opening-preview>(function(){const install=()=>(' + installOpeningPreviewBridge.toString() + ')(' + token + ',' + JSON.stringify(input.openingPreview).replace(/</g, '\\u003c') + ');if(window.__dshTavernHelperReady)window.__dshTavernHelperReady.then(install);else install();})();<\/script>' : '')
				+ (preparationRuntime && input.trustedCardMode === true ? '<script data-dsh-tavern-opening-host>(function(){const release=(' + installTavernTrustedHostFacade.toString() + ')(window.parent,window,10,{mvuOpening:true});window.addEventListener("pagehide",release,{once:true});window.addEventListener("unload",release,{once:true});})();<\/script>' : '')
				+ '</head><body class="no-blur">' + (input && input.helperContext ? (input.openingPreview ? '<script data-dsh-tavern-legacy-composer>(' + installLegacyTavernComposer.toString() + ')();<\/script>' : '<script data-dsh-tavern-message-composer>window.__dshTavernComposerReady=(' + installTavernScriptComposer.toString() + ')(window,window.__dshMessageCall,' + token + ').catch(console.error);<\/script>') : '') + (preparationRuntime ? preparationRuntime.body : '') + '<script data-dsh-tavern-touch>(' + installTavernFrameTouch.toString() + ')(' + token + ',' + scrollTavernTouchChain.toString() + ');<\/script>' + authorHtml + layoutNormalizer + fontRuntime + (input && input.persistent ? "" : textColorRuntime) + reporter + readyReporter + activityReporter + '</body></html>';
            if(!input.contextFromParent||!input.helperContext)return frameHtml;
            // Context arrives by authenticated postMessage before author scripts
            // are parsed. Keep full synchronous Helper APIs without repeating
            // the entire history in every retained srcdoc string.
            const bootstrap=function(token,html){
                let done=false,timer;
                function receive(event){const data=event.data;if(done||event.source!==parent||data?.type!=="dsh-tavern-frame-bootstrap"||data.token!==token)return;done=true;clearInterval(timer);removeEventListener("message",receive);window.__dshMessageContext=data.context;document.open();document.write(html);document.close();}
                addEventListener("message",receive);
                const request=()=>parent.postMessage({type:"dsh-tavern-frame-bootstrap-request",token},"*");
                timer=setInterval(request,200);request();
            };
            return '<!doctype html><html><head>'+tavernFrameCsp(input)+'</head><body><script>('+bootstrap.toString()+')('+token+','+JSON.stringify(frameHtml).replace(/</g,'\\u003c')+');<\/script></body></html>';

		}

		function encodeTavernScriptSource(value) {
			const binary = encodeURIComponent(String(value || "")).replace(/%([0-9A-F]{2})/g, function (_, hex) { return String.fromCharCode(parseInt(hex, 16)); });
			if (typeof btoa === "function") return btoa(binary);
			const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
			let result = "";
			for (let index = 0; index < binary.length; index += 3) {
				const a = binary.charCodeAt(index);
				const b = index + 1 < binary.length ? binary.charCodeAt(index + 1) : 0;
				const c = index + 2 < binary.length ? binary.charCodeAt(index + 2) : 0;
				result += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)]
					+ (index + 1 < binary.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=")
					+ (index + 2 < binary.length ? alphabet[c & 63] : "=");
			}
			return result;
		}

		// @include modules/helper-writer-context.js
		// @include modules/helper-frame-transport.js

		// @include st-compat/events.js

// @include st-compat/popup.js

// @include st-compat/chat-data.js

		// @include st-compat/context.js


// @include modules/helper-bootstrap.js

		// @include modules/mvu-bundle-loader.js

		// @include modules/helper-frame-module-loader.js

// @include modules/helper-host.js

        // @include modules/mvu-frame-dependencies.js
		// @include modules/mvu-version.js
        // @include modules/mvu-global-dependency.js
		// @include modules/helper-frame-document.js

// @include modules/helper-script-runtime.js

// @include modules/script-execution.js

		function TavernScriptRuntime(props) {
			const owner = props.owner;
			const state = React.useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
			if(state.sessionId&&state.blockedByOtherWindow)return React.createElement(React.Fragment,null,React.createElement(TavernScriptInitializationNotice,{state:state.initializationState,retryDrain:owner.retrySpDrain}),React.createElement(TavernScriptOwnershipRecovery,{owner}));
            if (!state.sessionId) return null;
			return React.createElement(React.Fragment, null, React.createElement(TavernMvuVersion,{runtime:state.mvuVersionSelection}), React.createElement(TavernScriptInitializationNotice, { state: state.initializationState,retryDrain:owner.retrySpDrain }), React.createElement(TavernMvuLoadRecovery, { state: state.loadState, retry: owner.retryMvuLoad, paused: state.mvuSettlementPaused === true, busy: state.mvuPauseBusy === true, error: state.mvuPauseError || "", setPaused: owner.setMvuSettlementPaused }));
		}

        function TavernScriptOwnershipRecovery(props){
            const h=React.createElement,[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
            return h('div',{role:'status',className:'dsh-tavern-script-ownership',style:{padding:'8px 12px',fontSize:'13px'}},h('span',null,'脚本正在另一个窗口运行。 '),h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:async()=>{setBusy(true);setError('');try{await props.owner.takeOver()}catch(e){setError(e.message)}finally{setBusy(false)}}},busy?'正在切换…':'在此窗口运行'),error?h('div',{role:'alert'},error):null);
        }

        function TavernScriptInitializationNotice(props) {
            const state = props.state;
            if(state?.spDrainError)return React.createElement("div",{role:"alert",className:"dsh-tavern-script-initialization"},(state.spDrainSuperseded?"":"SP 原包未保存内容与执行权已保留：")+state.spDrainError,!state.spDrainSuperseded&&props.retryDrain?React.createElement("button",{type:"button",onClick:props.retryDrain},"重试保存"):null);
            if (state?.spTimedOut) return React.createElement("div", { role: "alert", className: "dsh-tavern-script-initialization", style: { padding: "8px 12px", fontSize: "13px" } }, "SP 原包初始化尚未完成，缓存保持只读。请打开原包检查恢复提示，或重新加载脚本后重试。");
            if (!state || state.phase !== "initializing") return null;
            return React.createElement("div", { role: "status", className: "dsh-tavern-script-initialization", style: { padding: "8px 12px", fontSize: "13px" } }, "脚本初始化中，请稍候。发送后会等待必需脚本准备完成。" + (state.total > 1 ? "（" + Math.max(0, state.total - state.pending - state.failed) + "/" + state.total + "）" : ""));
        }

		function TavernMvuLoadRecovery(props) {
			const state = props.state, busy = props.busy === true;
			const box = { padding: "8px 12px", fontSize: "13px", maxWidth: "min(420px, 80vw)" };
			const note = props.error ? React.createElement("div", { role: "alert", style: { overflowWrap: "anywhere" } }, props.error) : null;
			// R8 1.5: this game's settlement was switched off; the story goes on, variables stay put.
			if (props.paused) return React.createElement("div", { role: "status", style: box },
				React.createElement("div", null, "本局已关闭 MVU 变量结算：剧情照常进行，变量（状态栏数值等）不再更新。"),
				props.setPaused ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { void props.setPaused(false); } }, busy ? "正在切换…" : "重新开启 MVU 变量结算") : null, note);
			if (!state || state.phase === "ready") return null;
			const failed = state.phase === "failed" || state.phase === "error";
			return React.createElement("div", { role: failed ? "alert" : "status", style: box },
				React.createElement("div", null, state.phase === "failed" ? "MVU 下载失败，已自动重试两次。剧情可以照常进行；变量结算先暂停，重新加载成功后会自动继续。" : state.phase === "error" ? "这张卡的 MVU 变量系统没法在这里运行，变量结算已暂停。可以关闭本局 MVU 变量结算继续玩（变量不再更新），或在「脚本管理」里换用兼容的 MVU 版本。" : state.phase === "evaluating" ? "正在初始化 MVU…" : "正在加载 MVU…"),
				// R8 Z87: the reason line used to be swallowed by an operator-precedence slip.
				failed && state.error ? React.createElement("div", { style: { opacity: 0.7, overflowWrap: "anywhere" } }, state.error) : null,
				state.canRetry ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: props.retry }, "重新加载 MVU") : null,
				state.phase === "error" && props.setPaused ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { void props.setPaused(true); } }, busy ? "正在关闭…" : "关闭本局 MVU 变量结算并继续") : null, note);
		}

		const TAVERN_FRAME_MAX_HEIGHT = 1200;
		function clampTavernFrameHeight(value) {
			return Math.max(48, Math.min(TAVERN_FRAME_MAX_HEIGHT, Math.ceil(Number(value) || 48)));
		}
		// A card's fixed overlay (a confirm dialog) is laid out against the frame's own
		// viewport. A frame taller than the visible chat put it off screen, so a frame
		// shows at most one screen and scrolls inside (Z94). An opening preview's frame keeps to the
		// preview's free height (tavernPreviewFrameCap).
		const TAVERN_FRAME_MIN_VIEWPORT = 240, TAVERN_FRAME_VIEWPORT_MARGIN = 24;
		function tavernFrameScrollViewport(node) {
			for (let current = node && node.parentElement; current; current = current.parentElement) {
				const view = current.ownerDocument && current.ownerDocument.defaultView;
				const overflow = view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(current).overflowY : "";
				if (/^(?:auto|scroll|overlay)$/.test(overflow) && current.clientHeight > 0) return current;
			}
			return null;
		}
		// Opening preparation (upstream 5bb621f2): the dialog never exceeds the screen and only its
		// preview shrinks. The preview's frame keeps to the height the preview may take beside the
		// dialog's other rows, so it scrolls inside and a card's fixed dialog stays in view (Z94).
		// The dialog's max height sets it, not the preview's current size, which follows the frame.
		const TAVERN_FRAME_MIN_PREVIEW = 120;
		function tavernPreviewFrameCap(slot, preview, picker, hostWindow) {
			const view = picker.ownerDocument && picker.ownerDocument.defaultView || hostWindow;
			const limit = parseFloat(view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(picker).maxHeight : "");
			if (!Number.isFinite(limit)) return TAVERN_FRAME_MAX_HEIGHT;
			const others = picker.scrollHeight - preview.offsetHeight + (picker.offsetHeight - picker.clientHeight);
			const above = slot.getBoundingClientRect().top - preview.getBoundingClientRect().top + preview.scrollTop;
			const chrome = preview.offsetHeight - preview.clientHeight;
			return Math.max(TAVERN_FRAME_MIN_PREVIEW, Math.min(TAVERN_FRAME_MAX_HEIGHT, Math.floor(limit - others - above - chrome)));
		}
		function tavernFrameViewportCap(node, hostWindow) {
			if (!node) return TAVERN_FRAME_MAX_HEIGHT;
			const picker = typeof node.closest === "function" ? node.closest(".dsh-tavern-card-picker") : null;
			if (picker) {
				const preview = node.closest(".dsh-tavern-greeting-preview");
				return preview ? tavernPreviewFrameCap(node, preview, picker, hostWindow) : TAVERN_FRAME_MAX_HEIGHT;
			}
			const viewport = tavernFrameScrollViewport(node);
			const visible = viewport ? viewport.clientHeight : Number(hostWindow && hostWindow.innerHeight) || TAVERN_FRAME_MAX_HEIGHT;
			return Math.max(TAVERN_FRAME_MIN_VIEWPORT, Math.min(TAVERN_FRAME_MAX_HEIGHT, Math.floor(visible - TAVERN_FRAME_VIEWPORT_MARGIN)));
		}
		// Z98 (user 2026-10-09: 甲): the player's action opened a dialog covering a message frame
		// that is partly out of view (the chat sits at the bottom, the dialog at the frame's top).
		// Show the whole frame; Z94 keeps a frame within one screen, so "nearest" is enough.
		function revealTavernFrame(node) {
			const viewport = node ? tavernFrameScrollViewport(node) : null;
			if (!viewport || typeof node.scrollIntoView !== "function") return false;
			const frame = node.getBoundingClientRect(), view = viewport.getBoundingClientRect();
			const top = view.top + viewport.clientTop, bottom = top + viewport.clientHeight;
			if (frame.top >= top && frame.bottom <= bottom) return false;
			node.scrollIntoView({ block: frame.height <= viewport.clientHeight ? "nearest" : "start", inline: "nearest" });
			return true;
		}
		function estimatedTavernFrameHeight(content) {
			const chars = String(content || "").length;
			return clampTavernFrameHeight(Math.max(160, Math.min(1200, 160 + Math.ceil(chars / 80) * 18)));
		}
		function tavernFrameHeightKey(props) {
			return ["dsh-tavern-frame-height", String(props.sessionId || ""), String(props.turn || 0), String(props.partIndex || 0), String(String(props.content || "").length)].join(":");
		}
		function restoredTavernFrameHeight(key, content) {
			try {
				const saved = Number(window.sessionStorage.getItem(key));
				if (Number.isFinite(saved) && saved >= 48) return clampTavernFrameHeight(saved);
			} catch (_) {}
			return estimatedTavernFrameHeight(content);
		}
		function rememberTavernFrameHeight(storage, key, value) {
			try {
				storage.setItem(key, value);
				const keys = [];
				for (let index = 0; index < storage.length; index++) { const stored = storage.key(index); if (stored?.startsWith('dsh-tavern-frame-height:') && stored !== key) keys.push(stored); }
				while (keys.length >= 256) storage.removeItem(keys.shift());
			} catch (_) {}
		}

		function nextTavernFrameToken() {
			return window.crypto && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : String(Date.now()) + ":" + String(Math.random());
		}

		function createTavernHelperContextUpdate(previous, next, previousTurn, nextTurn) {
			function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
			function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
			const target = next && typeof next === "object" ? next : null;
			if (!target) return null;
			const turn = Math.max(0, Number(nextTurn) || 0);
			if (!previous || Number(previous.version) !== Number(target.version) || Number(target.stateRevision) < Number(previous.stateRevision)) {
				// Recovery replaces the view's state too; notify read-only renderers after installation.
				return { version: 1, kind: "snapshot", stateRevision: Math.max(0, Number(target.stateRevision) || 0), turn: turn, context: clone(target), events: ["MESSAGE_UPDATED", "mag_variable_update_ended"] };
			}
			const operations = [];
			const beforeMessages = Array.isArray(previous.messages) ? previous.messages : [];
			const afterMessages = Array.isArray(target.messages) ? target.messages : [];
			const shared = Math.min(beforeMessages.length, afterMessages.length);
			let variablesChanged = false;
			for (let index = 0; index < shared; index += 1) {
				if (same(beforeMessages[index], afterMessages[index])) continue;
				operations.push({ op: "message.replace", index: index, value: clone(afterMessages[index]) });
				if (!same(beforeMessages[index] && beforeMessages[index].variables, afterMessages[index] && afterMessages[index].variables)) variablesChanged = true;
			}
			if (afterMessages.length > shared) operations.push({ op: "messages.append", values: clone(afterMessages.slice(shared)) });
			if (afterMessages.length < beforeMessages.length) operations.push({ op: "messages.truncate", length: afterMessages.length });
			for (const key of ["turnMessageIds", "chatVariables", "scriptVariables", "lifecycleRevision"]) {
				if (same(previous[key], target[key])) continue;
				operations.push({ op: "value.replace", key: key, value: clone(target[key]) });
				if (key === "chatVariables" || key === "scriptVariables") variablesChanged = true;
			}
			// MVU switches release a frame's opening wait (Z96); they are not message changes.
			const messageOperations = operations.length;
			for (const key of ["mvuEnabled", "mvuSettlementPaused"]) if (!same(previous[key], target[key])) operations.push({ op: "value.replace", key: key, value: clone(target[key]) });
			const stateRevision = Math.max(0, Number(target.stateRevision) || 0);
			if (operations.length === 0 && Number(previousTurn) === turn && Number(previous.stateRevision) === stateRevision) return null;
			const events = [];
			if (afterMessages.length > beforeMessages.length && afterMessages.slice(beforeMessages.length).some(function (message) { return message && message.role === "assistant"; })) events.push("MESSAGE_RECEIVED");
			if (messageOperations > 0) events.push("MESSAGE_UPDATED");
			if (variablesChanged) events.push("mag_variable_update_ended");
			return { version: 1, kind: "patch", baseRevision: Math.max(0, Number(previous.stateRevision) || 0), stateRevision: stateRevision, turn: turn, operations: operations, events: events };
		}

		function applyTavernHelperContextUpdate(previous, update) {
			function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
			if (!update || Number(update.version) !== 1) throw new Error("不支持的 Helper Context 更新协议");
			if (update.kind === "snapshot") return { context: clone(update.context || {}), turn: Math.max(0, Number(update.turn) || 0), events: Array.isArray(update.events) ? update.events.slice() : [] };
			const before = previous && typeof previous === "object" ? previous : {};
			if (update.kind !== "patch" || Math.max(0, Number(before.stateRevision) || 0) !== Math.max(0, Number(update.baseRevision) || 0)) throw new Error("Helper Context 版本失配");
			// Patch operations replace complete messages/values; untouched history stays shared.
			// Copy the envelope and message list so append/truncate never mutate the prior view.
			const context = Object.assign({}, before, { messages: Array.isArray(before.messages) ? before.messages.slice() : [] });
			for (const operation of Array.isArray(update.operations) ? update.operations : []) {
				if (operation.op === "message.replace") context.messages[Math.max(0, Number(operation.index) || 0)] = clone(operation.value);
				else if (operation.op === "messages.append") context.messages.push(...clone(Array.isArray(operation.values) ? operation.values : []));
				else if (operation.op === "messages.truncate") context.messages.length = Math.max(0, Number(operation.length) || 0);
				else if (operation.op === "value.replace") context[operation.key] = clone(operation.value);
			}
			context.stateRevision = Math.max(0, Number(update.stateRevision) || 0);
			return { context: context, turn: Math.max(0, Number(update.turn) || 0), events: Array.isArray(update.events) ? update.events.slice() : [] };
		}

		// One transport per document: a loading iframe retains its bootstrap baseline.
		// State changes are coalesced until ready; recovery uses the same wire protocol.
		function createTavernFrameContextChannel(document) {
			let node = null;
			let ready = false;
			let current = { context: document.helperContext, turn: document.turn };
			return Object.freeze({
				attach: function (value) {
					node = value;
					if (!value) { ready = false; current = { context: document.helperContext, turn: document.turn }; }
				},
				accepts: function (event) { return Boolean(node && node.contentWindow && event.source === node.contentWindow && event.data && event.data.token === document.token); },
				element: function () { return node; },
				sync: function (context, turn, mode) {
					if (mode === "ready") ready = true;
					if (!ready || !node || !node.contentWindow || !context) return;
					const update = createTavernHelperContextUpdate(mode === "snapshot" ? null : current.context, context, current.turn, turn);
					if (!update) return;
					node.contentWindow.postMessage({ type: "dsh-tavern-helper-context-update", token: document.token, update: update }, "*");
					current = { context: context, turn: turn };
				}
			});
		}

		// Owns document replacement, authenticated frame messages and their cleanup.
		// React only renders the visible/pending documents and controls lazy activation.
		// @include modules/frame-visibility.js
        // @include modules/message-html-policy.js
        const messageFrameContexts = new WeakMap();
		function createTavernMessageFrameLifecycle(initial, options) {
			const hostWindow = options && options.window || window;
			const invoke = options && options.rpc || rpc;
			const configuredSlashExecutor = options && options.executeSlash;
			const invalidate = options && options.invalidate || function (sessionId) { liveTavernView.invalidate(sessionId); };
			const channels = new Map();
            const touchRelay = createTavernTouchRelay(hostWindow);
			const frameSizeObservers = new Map();
            const frameOverlayObservers = new Map();
            const frameVisibility = new Map();
			let props = initial;
			let scopedContextKey, scopedContext;
			function frameContext(value) {
				if (props.trustedCardMode === true || !value) return value;
				const key = typeof value.stateRevision === 'number' ? JSON.stringify([props.sessionId,value.version,value.stateRevision,value.lifecycleRevision,value.assetAccess?.prefix]) : undefined;
				if (key !== undefined && key === scopedContextKey) return scopedContext;
				scopedContextKey=key; scopedContext=messageFrameContexts.get(value);
                if(!scopedContext){scopedContext=projectTavernScriptContext(value,['__dsh_message__'],{});messageFrameContexts.set(value,scopedContext);} return scopedContext;
			}
			let frozenHelperContext = initial.helperContext;
			let helperContext = frameContext(frozenHelperContext);
			let refreshRevision = 0;
			let runtimeTimer = null;
			let pendingRuntime = null;
			let listener = null;
			let lifetime = 0;
			let synchronizationKey = "";
			let lastFontSize = null, lastColorScheme = null, lastReadingSpacing = null;
			let documentInputs = null;
			let cachedDocumentKey = "";
            let composerStop = null, composerRevision = 0;
            let suspended=false;
            const documents=new Set();
			let desired = createDocument();
			let visible = desired;
			let pending = null;
			let height = restoredTavernFrameHeight(visible.heightKey, visible.content);
			function documentKey() {
				const values = [props.sessionId, props.content, props.persistent === true ? 0 : props.turn, props.observeMvuView, props.runtimeReporting, props.persistent, props.trustedCardMode, Boolean(props.helperContext), props.helperContext?.assetAccess?.prefix, JSON.stringify(props.openingPreview), refreshRevision];
				if (!documentInputs || values.some(function (value, index) { return value !== documentInputs[index]; })) {
					documentInputs = values;
					cachedDocumentKey = JSON.stringify(values);
				}
				return cachedDocumentKey;
			}
			function createDocument(staticStatusCandidate) {
				const document = {
					key: documentKey(), token: nextTavernFrameToken(),
					helperContext: helperContext, turn: props.turn,
					heightKey: tavernFrameHeightKey(props), content: props.content,
					trustedCardMode: staticStatusCandidate ? false : props.trustedCardMode, staticStatusCandidate: staticStatusCandidate === true, refreshRequested: false
				};
				const documentOptions = { content: props.content, token: document.token, openingPreview: props.openingPreview, helperContext: helperContext, contextProjected:true, contextFromParent:true, trustedCardMode: document.trustedCardMode === true, staticStatusCandidate: document.staticStatusCandidate, refreshLegacyStatus: props.refreshLegacyStatus, turn: props.turn, observeMvuView: props.observeMvuView, runtimeReporting: props.runtimeReporting, persistent: props.persistent, preserveInstance: props.preserveInstance, textColorsEnabled: tavernTextColorsEnabled(hostWindow), colorScheme: hostWindow.document?.body?.hasAttribute?.("data-ds-dark-theme") ? "dark" : "light" };
                let html;
                documents.add(document);
                document.dropSourceCache=function(){html=undefined;};
                Object.defineProperty(document,"html",{enumerable:true,get:function(){if(html===undefined){documents.add(document);html=buildTavernFrameDocument(documentOptions);}return html;}});
				const channel = createTavernFrameContextChannel(document);
				// Stable callback identity preserves the per-document delta baseline.
				document.ref = function (node) {
                    const previous = frameSizeObservers.get(document.token);
                    if (previous) { previous.disconnect(); frameSizeObservers.delete(document.token); }
					if (!node) {touchRelay.stop();document.dropSourceCache();documents.delete(document);}
					channel.attach(node);
                    document.releaseSpSurface?.();
                    document.releaseSpSurface=node?tavernSpLiveSurfaces.register({node,token:document.token,hold:false,identity:{sessionId:props.sessionId,lifecycleRevision:Number(helperContext?.lifecycleRevision||0),messageId:Number(helperContext?.turnMessageIds?.[String(props.turn)]??-1)},current:()=>Boolean(listener&&document===visible&&channels.get(document.token)===channel)}):null;
                    document.releaseDisplayedMessage?.();
                    document.releaseDisplayedMessage = node && document.trustedCardMode ? tavernDisplayedMessages.bind(node.contentWindow,()=>({
                        trusted:true,current:Boolean(listener && document===visible && channels.get(document.token)===channel),
                        sessionId:props.sessionId,lifecycleRevision:Number(helperContext?.lifecycleRevision||0)
                    })) : null;
                    frameOverlayObservers.get(document.token)?.();
                    frameOverlayObservers.delete(document.token);
                    if (node && document.trustedCardMode) frameOverlayObservers.set(document.token, observeTrustedTavernFrameOverlay(hostWindow, node, function () {
                        if (listener && document === visible && channels.get(document.token) === channel && channel.element() === node) revealTavernFrame(node);
                    }));
                    frameVisibility.get(document.token)?.();
                    frameVisibility.delete(document.token);
                    if (node) frameVisibility.set(document.token, observeTavernFrameVisibility(hostWindow, node, document.token));
                    // Trusted cards may replace their document and lose our reporter,
                    // then resize frameElement directly. Observe outside that document.
                    if (node && document.trustedCardMode && typeof hostWindow.MutationObserver === "function") {
                        const observer = new hostWindow.MutationObserver(function () {
                            if (channel.element() !== node || frameSizeObservers.get(document.token) !== observer) return;
                            const raw = String(node.style && node.style.height || "");
                            if (!/^\d+(?:\.\d+)?px$/.test(raw)) return;
                            const value = clampTavernFrameHeight(parseFloat(raw));
                            if (document.height === value && (document !== visible || height === value)) return;
                            document.height = value;
                            if (document === visible) { rememberHeight(document, value); publish(); }
                        });
                        frameSizeObservers.set(document.token, observer);
                        observer.observe(node, { attributes: true, attributeFilter: ["style"] });
                    }
					if (node) channels.set(document.token, channel);
					else channels.delete(document.token);
				};
				return document;
			}
            function canSuspend(){return props.eager!==true&&props.persistent!==true&&props.preserveInstance!==true&&!tavernSpLiveSurfaces.isHeld(channels.get(visible?.token)?.element())&&!visible?.userState&&!pending?.userState;}
            function suspend(){
                if(suspended||!canSuspend())return false;
                suspended=true;lifetime++;cancelRuntimeReport();touchRelay.stop();
                for(const document of new Set([visible,pending,desired]))if(document){document.ref(null);document.dropSourceCache();}
                channels.clear();if(composerStop){composerStop();composerStop=null;}
                desired=createDocument();visible=desired;pending=null;synchronizationKey="";publish();return true;
            }
			function snapshot() { return { visibleDocument: visible, pendingDocument: pending, height: height }; }
			function publish() { if (listener) listener(snapshot()); }
			function cancelRuntimeReport() {
				if (runtimeTimer !== null) hostWindow.clearTimeout(runtimeTimer);
				runtimeTimer = null;
				pendingRuntime = null;
			}
			function sendContext(document, mode) {
				const channel = document && channels.get(document.token);
				if (channel) channel.sync(helperContext, props.turn, mode);
			}
			function sendTextColors(document) {
                channels.forEach(function (channel, token) {
                    if (document && token !== document.token) return;
                    const node = channel.element();
                    if (node && node.contentWindow) node.contentWindow.postMessage({ type: "dsh-tavern-text-colors", token: token, enabled: tavernTextColorsEnabled(hostWindow), textColorOverrides: tavernTextColorOverrides(hostWindow), colorScheme: hostWindow.document?.body?.hasAttribute?.("data-ds-dark-theme") ? "dark" : "light" }, "*");
                });
            }
			function sendFontSize(document) {
				const body = hostWindow.document && hostWindow.document.body;
				if (!body || typeof hostWindow.getComputedStyle !== "function") return;
				const value = parseFloat(hostWindow.getComputedStyle(body).getPropertyValue("--dsh-content-font-size"));
				const fontSize = props.followContentFont !== false && Number.isFinite(value) && value >= 8 && value <= 48 ? value : 14;
				const colorScheme = body.hasAttribute?.("data-ds-dark-theme") ? "dark" : "light";
                const computed=hostWindow.getComputedStyle(body),lineHeight=parseFloat(computed.getPropertyValue('--dsh-content-line-height')),letterSpacing=parseFloat(computed.getPropertyValue('--dsh-content-letter-spacing')),spacing=JSON.stringify([lineHeight,letterSpacing]);
				if (!document && fontSize === lastFontSize && colorScheme === lastColorScheme && spacing===lastReadingSpacing) return;
                lastReadingSpacing=spacing;
				lastColorScheme = colorScheme;
				lastFontSize = fontSize;
				channels.forEach(function (channel, token) {
					if (document && token !== document.token) return;
					const node = channel.element();
					if (node && node.contentWindow) node.contentWindow.postMessage({ type: "dsh-tavern-font-size", token: token, fontSize: fontSize, lineHeight, letterSpacing, textColorsEnabled: tavernTextColorsEnabled(hostWindow), textColorOverrides: tavernTextColorOverrides(hostWindow), colorScheme: colorScheme }, "*");
				});
			}
			function reconcile() {
				if (desired.key === visible.key) {
					if (pending) { pending = null; publish(); }
				} else if (!pending || pending.key !== desired.key) {
					pending = desired;
					publish();
				}
			}
			function update(next) {
				const sessionChanged = props.sessionId !== next.sessionId;
				if (sessionChanged || props.turn !== next.turn || props.partIndex !== next.partIndex) {
					lifetime++;
					cancelRuntimeReport();
				}
				const previousContext = helperContext;
				props = next;
				if (sessionChanged || props.eager === true) frozenHelperContext = props.helperContext;
				helperContext = frameContext(props.eager === true ? props.helperContext : frozenHelperContext);
				if (pending?.staticStatusCandidate && ['version','stateRevision','lifecycleRevision'].some(key => previousContext?.[key] !== helperContext?.[key])) {
					refreshRevision++; desired = createDocument(true);
				}
				if (desired.key !== documentKey()) desired = createDocument();
				if (sessionChanged) {
					// Never keep an old conversation's page eligible for writes in a new one.
					channels.clear();
					visible = desired; pending = null;
					height = restoredTavernFrameHeight(visible.heightKey, visible.content);
					publish();
				} else reconcile();
				const contextKey = helperContext ? [helperContext.version, helperContext.stateRevision, helperContext.lifecycleRevision].map(function (value) { return String(Number(value) || 0); }).join(":") : "";
				const nextSynchronizationKey = visible.token + ":" + String(props.turn) + ":" + contextKey;
				// Height changes and parent rerenders must not rescan the message history.
				if (nextSynchronizationKey !== synchronizationKey) {
					synchronizationKey = nextSynchronizationKey;
					sendContext(visible);
				}
			}
			function rememberHeight(document, value) {
				height = value;
				rememberTavernFrameHeight(hostWindow.sessionStorage, document.heightKey, value);
			}
			function receive(event) {
				const data = event && event.data;
				const channel = data && channels.get(data.token);
				if (!channel || !channel.accepts(event)) return;
				const sourceDocument = visible.token === data.token ? visible : (pending && pending.token === data.token ? pending : null);
				if (!sourceDocument) return;
                if(data.type==="dsh-tavern-frame-bootstrap-request"){event.source.postMessage({type:"dsh-tavern-frame-bootstrap",token:data.token,context:sourceDocument.helperContext},"*");return;}
                function cancelStaticRefresh(reason) { if (pending?.staticStatusCandidate) { pending = null; desired = visible; visible.key = documentKey(); visible.refreshRequested = true; if(reason)visible.refreshNotice=reason; publish(); if(reason)tavernErrorHub.report('侧栏自动刷新',new Error(reason),{sessionId:props.sessionId}); } }
                if(data.type==="dsh-tavern-frame-stateful"){sourceDocument.userState=true;if(sourceDocument===visible)cancelStaticRefresh();return;}
                if (data.type === 'dsh-tavern-status-refresh-failed') { cancelStaticRefresh(data.reason==='structure-changed'?'内容结构已变化，请刷新面板':'面板未能自动更新，请刷新面板'); return; }
                if (sourceDocument.staticStatusCandidate && data.type === 'dsh-tavern-status-snapshot') {
                    if (sourceDocument !== pending || sourceDocument !== desired || visible.userState || visible.helperWrite) { cancelStaticRefresh(); return; }
                    sourceDocument.snapshotHtml = String(data.html || '');
                    channels.get(visible.token)?.element()?.contentWindow?.postMessage({type:'dsh-tavern-status-apply',token:visible.token,refreshToken:sourceDocument.token,html:sourceDocument.snapshotHtml,rootAttributes:data.rootAttributes,reads:data.reads}, '*');
                    return;
                }
                if (sourceDocument === visible && data.type === 'dsh-tavern-status-applied' && pending?.staticStatusCandidate && pending.snapshotHtml !== undefined && data.refreshToken === pending.token) {
                    visible.key = desired.key; visible.refreshRequested = false; desired = visible; pending = null; publish(); return;
                }
                if (data.type === 'dsh-tavern-helper-call' && !tavernStatusReadCall(data.method, data.args)) {
                    if (sourceDocument.staticStatusCandidate) {
                        event.source.postMessage({type:'dsh-tavern-helper-response',token:data.token,requestId:data.requestId,ok:false,error:'自动刷新候选仅可读取显示资料'}, '*');
                        cancelStaticRefresh('自动刷新候选尝试写入，已保留原实例'); return;
                    }
                    sourceDocument.helperWrite = true;
                    if (sourceDocument === visible) cancelStaticRefresh();
                }
                // Z96: the frame holds a card's opening until MVU has initialized message 0.
                if(data.type==="dsh-tavern-mvu-opening-wait"){sourceDocument.mvuWaiting=data.waiting===true;if(sourceDocument===visible)publish();return;}
                // Z98: the frame reports a dialog the player's action opened over it; show the whole frame.
                if(data.type==="dsh-tavern-frame-overlay"){if(sourceDocument===visible)revealTavernFrame(channel.element());return;}
				const requestProps = props;
				const requestLifetime = lifetime;
				function current() { return lifetime === requestLifetime && channels.get(data.token) === channel && (visible === sourceDocument || pending === sourceDocument); }
				if (data.type === "dsh-tavern-status-stale" && props.persistent === true && (props.preserveInstance !== true || props.refreshLegacyStatus === true) && sourceDocument === visible && sourceDocument.key === desired.key && !sourceDocument.refreshRequested && !sourceDocument.userState && !sourceDocument.helperWrite) {
					sourceDocument.refreshRequested = true;
					refreshRevision++;
					desired = createDocument(props.refreshLegacyStatus === true);
					reconcile();
					return;
				}
				if (data.type === "dsh-tavern-frame-ready") {
                    if (sourceDocument.staticStatusCandidate) { event.source.postMessage({type:'dsh-tavern-status-snapshot-request',token:data.token}, '*'); return; }
                    frameVisibility.get(data.token)?.sync();
					sendFontSize(sourceDocument);
					sendContext(sourceDocument, "ready");
                    if (sourceDocument === visible || sourceDocument === pending && pending.key === desired.key) props.onBodyReady?.();
					if (sourceDocument === pending && pending.key === desired.key) {
						rememberHeight(pending, pending.height || restoredTavernFrameHeight(pending.heightKey, pending.content));
						touchRelay.stop();
						visible = pending; pending = null;
						publish();
					}
				} else if (data.type === "dsh-tavern-frame-touch-start" || data.type === "dsh-tavern-frame-scroll") {
                    if (sourceDocument === visible && channel.element()) touchRelay.receive(channel.element(),data.token,data);
				} else if (data.type === "dsh-tavern-frame-height") {
					sourceDocument.height = clampTavernFrameHeight(data.height);
					if (sourceDocument === visible) { rememberHeight(visible, sourceDocument.height); publish(); }
				} else if (data.type === "dsh-tavern-helper-context-request") {
					sendContext(sourceDocument, "snapshot");
				} else if (data.type === "dsh-tavern-mvu-view-used" && props.observeMvuView !== false && props.sessionId && props.turn > 0) {
					invoke("captureDisplayRuntime", { turn: props.turn, partIndex: props.partIndex, runtime: { capturedAt: Date.now(), mvuViewUsed: true } }, props.sessionId).then(function (result) {
						if (current() && result && result.captured === true) invalidate(requestProps.sessionId);
					}, function () {});
				} else if (data.type === "dsh-tavern-frame-runtime" && props.runtimeReporting !== false && props.sessionId && props.turn > 0) {
					pendingRuntime = data.runtime;
					if (runtimeTimer === null) runtimeTimer = hostWindow.setTimeout(function () {
						runtimeTimer = null;
						const runtime = pendingRuntime; pendingRuntime = null;
						if (current()) invoke("captureDisplayRuntime", { turn: requestProps.turn, partIndex: requestProps.partIndex, runtime: Object.assign({}, runtime, { panelId: requestProps.panelId || "", placement: requestProps.placement || (requestProps.persistent ? "sidebar" : "message") }) }, requestProps.sessionId).catch(function () {});
					}, 1000);
				} else if ((data.type === "dsh-tavern-opening-worldbook" || data.type === "dsh-tavern-opening-save" || data.type === "dsh-tavern-opening-read") && !props.sessionId && props.openingPreview) {
					void (async function () {
					try {
						if (sourceDocument.key !== desired.key) throw new Error("开场预览已失效");
						const preview = props.openingPreview;
						let result;
						if (data.type === "dsh-tavern-opening-read") {
							result = await invoke("getOpeningPreparation", { id: preview.preparationId });
						} else if (data.type === "dsh-tavern-opening-worldbook") {
							if (!preview.preparationId) throw new Error("开局草稿不存在");
							result = await invoke("replaceOpeningWorldbook", { id: preview.preparationId, entries: data.entries, expectedEntries: data.expectedEntries });
						} else {
							openingPreviewSelection(preview, data.swipeId);
							result = preview.preparationId ? await invoke("saveOpeningSelection", { id: preview.preparationId, openingId: openingPreviewSelection(preview, data.swipeId) }) : { saved: true };
						}
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
					} catch (error) {
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
					}
					})();
				} else if (data.type === "dsh-tavern-opening-select" && !props.sessionId && props.openingPreview) {
					try {
						const openingId = openingPreviewSelection(props.openingPreview, data.swipeId);
						if (sourceDocument !== visible || sourceDocument.key !== desired.key || typeof props.onSelectOpening !== "function") throw new Error("开场预览已失效");
						props.onSelectOpening(openingId);
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: true }, "*");
					} catch (error) {
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
					}
				} else if (data.type === "dsh-tavern-helper-call" && data.method === "getTavernSqlCode") {
                    loadTavernSqlCode(hostWindow).then(sqlCode=>{if(current())event.source.postMessage({type:"dsh-tavern-helper-response",token:data.token,requestId:data.requestId,ok:true,result:{sqlCode}},"*");},error=>{if(current())event.source.postMessage({type:"dsh-tavern-helper-response",token:data.token,requestId:data.requestId,ok:false,error:String(error.message||error)},"*");});
				} else if (data.type === "dsh-tavern-helper-call" && !props.sessionId && props.openingPreview) {
					// The pending frame initializes its private draft before it becomes visible.
					if (sourceDocument.key !== desired.key) return;
					// The frame shows one opening; its writes target that opening's slot (Z92).
					let openingId = "";
					try { openingId = openingPreviewSelection(props.openingPreview, props.openingPreview.selectedIndex); } catch (_) {}
                    if (data.method === "triggerTavernSlash") {
                        Promise.resolve().then(function () {
                            if (!current() || sourceDocument !== visible || sourceDocument.key !== desired.key) throw new Error("开场预览已失效");
                            const line = String(data.args?.line || "");
                            const parts = createTavernSlashSyntax().segments(line), head = createTavernSlashSyntax().parse(parts[0]);
                            if (parts.length === 1 && ["pass", "echo"].includes(head.name)) return invoke("callOpeningRuntime", { id: props.openingPreview.preparationId, method: data.method, args: { line }, openingId });
                            if (typeof props.onSubmitOpening !== "function") throw new Error("开场预览已失效，请重新打开");
                            return props.onSubmitOpening("", { prepare: function () {
                                if (!current() || sourceDocument !== visible || sourceDocument.key !== desired.key) throw new Error("开场预览已失效");
                                return invoke("callOpeningRuntime", { id: requestProps.openingPreview.preparationId, method: "prepareOpeningCommand", args: { line }, openingId }).then(function (result) {
                                    if (!current() || sourceDocument !== visible || sourceDocument.key !== desired.key) throw new Error("开场预览已失效");
                                    return result;
                                });
                            } }).then(function () { return { pipe: "", submitted: true }; });
                        }).then(function (result) {
                            if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
                        }, function (error) {
                            if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
                        });
                        return;
                    }
					invoke("callOpeningRuntime", { id: props.openingPreview.preparationId, method: data.method, args: Object.assign({}, data.args, { scriptId: data.scriptId }), openingId: openingId }).then(function (result) {
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
					}, function (error) {
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
					});
				} else if (data.type === "dsh-tavern-helper-call" && props.sessionId) {
					const allowedMethods = new Set(["tavernHelperBrowserCache","tavernScriptStorage","generateTavernHelperRaw", "prepareSessionOpening", "createTavernHelperMessages", "mutateTavernHelperHistory", "updateTavernHelperPrompts", "updateTavernHelperVariables", "updateTavernHelperMessages", "getTavernHelperWorldbook", "patchTavernHelperWorldbook", "replaceTavernHelperWorldbook"]);
					if (data.method === "startSessionOpening") {
						const request = sourceDocument.openingRequest;
						const start = async function () {
							if (!current() || !request || request.preparationId !== (data.args && data.args.preparationId)) throw new Error("请先保存开场选择");
							if (!sourceDocument.openingStart) sourceDocument.openingStart = new Promise(function (resolve, reject) {
								const detail = { request: request, sourceSessionId: props.sessionId, resolve: resolve, reject: reject, handled: false };
								hostWindow.dispatchEvent(new CustomEvent("dsh-tavern-start-session-opening", { detail: detail }));
								if (!detail.handled) reject(new Error("开局入口尚未就绪，请刷新页面"));
							}).catch(function (error) { sourceDocument.openingStart = null; throw error; });
							return sourceDocument.openingStart;
						};
						start().then(function (result) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						}, function (error) {
							tavernErrorHub.report("开始旅程", error);
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
						});
						return;
					}

                    if (data.method === 'tavernHelperComposer') {
                        Promise.resolve().then(() => {
                            if (!current() || sourceDocument.key !== desired.key || props.openingPreview) throw new Error('消息输入入口已失效');
                            const input = migrationHost?.composerInput(props.sessionId);
                            if (!input) throw new Error('输入框尚未就绪');
                            if (!composerStop) composerStop = input.state.subscribe(() => {
                                composerRevision++;
                                for (const [token, active] of channels) active.element()?.contentWindow?.postMessage({type:'dsh-tavern-composer-state',token,value:{draft:String(input.state.getSnapshot().draft||''),revision:composerRevision}},'*');
                            });
                            return performTavernComposerOperation(input,data.args?.operation,{revision:()=>composerRevision,running:migrationHost.composerRunning(props.sessionId),stop:()=>migrationHost.stopComposer(props.sessionId)});
                        }).then(result => { if(current()) event.source.postMessage({type:'dsh-tavern-helper-response',token:data.token,requestId:data.requestId,ok:true,result},'*'); }, error => { if(current()) event.source.postMessage({type:'dsh-tavern-helper-response',token:data.token,requestId:data.requestId,ok:false,error:error.message},'*'); });
                        return;
                    }
					if (data.method === "triggerTavernSlash") {
						const executeSlash = configuredSlashExecutor || requestProps.executeSlash;
						Promise.resolve().then(function () {
							assertTavernFrameSlash(data.args?.line,props.trustedCardMode === true);
							if (typeof executeSlash !== "function") throw new Error("当前界面无法触发生成，请刷新页面后重试");
							return executeSlash(String(data.args && data.args.line || ""), props.sessionId);
						}).then(function (result) {
							return invoke("getSession", {}, props.sessionId).then(function (snapshot) {
								const context = frameContext(snapshot && snapshot.view && snapshot.view.tavernHelper);
								if (context) helperContext = context;
								return Object.assign({}, result || {}, context ? { context: context } : {});
							});
						}).then(function (result) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						}, function (error) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error && error.message || error) }, "*");
						});
						return;
					}
					if (!allowedMethods.has(data.method)) return;
					const args = Object.assign({}, data.args || {}, { scriptScope:'frame',scriptId:'__dsh_message__',sessionId: props.sessionId, expectedLifecycleRevision: Math.max(0, Number(helperContext && helperContext.lifecycleRevision) || 0) });
                    const dispatch=()=>invoke(data.method,args,props.sessionId);
                    const receipt=data.method==='createTavernHelperMessages' ? deliverTavernMessageFloor(sourceDocument,data,dispatch) : dispatch();
                    receipt.then(function (result) {
						if(props.trustedCardMode !== true)result=projectTavernScriptResult(result,['__dsh_message__'],{});
						if (current() && data.method === "prepareSessionOpening") sourceDocument.openingRequest = result;
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						// A message-frame receipt updates only its writer. Wake the shared
						// authoritative view after committed variable writes so peers receive
						// the existing versioned context stream without replaying their DOM.
						if (data.method === "updateTavernHelperVariables" && current() && result && result.updated === true && result.stale !== true && result.transactional !== true
							&& (!result.context || (result.context.chatId === helperContext?.chatId && Number(result.context.lifecycleRevision) === Number(helperContext?.lifecycleRevision)))) invalidate(requestProps.sessionId);
					}, function (error) {
						if (data.method === "prepareSessionOpening") tavernErrorHub.report("开始旅程", error);
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error && error.message || error) }, "*");
					});
				}
			}
			return Object.freeze({
				update: update, snapshot: snapshot, canSuspend, suspend, resume:function(){suspended=false;},
				start: function (onChange) {
					listener = onChange;
					// Preview companions can import modules that append UI to the real host.
					// Give them the same lifetime cleanup as the conversation script runtime.
					const openingOwner = props.openingPreview && props.trustedCardMode ? "opening:" + (hostWindow.crypto && typeof hostWindow.crypto.randomUUID === "function" ? hostWindow.crypto.randomUUID() : String(Date.now()) + ":" + String(Math.random())) : "";
					const openingArtifacts = openingOwner
						? createTavernHostArtifactScope({ document: hostWindow.document,ownsToken:value=>value===visible.token||channels.has(value)||value===openingOwner }) : null;
					const releaseOpeningInsertions = openingArtifacts ? claimTavernHostInsertions(hostWindow.document, { token: openingOwner, group: openingOwner, frames: () => Array.from(channels.values(), channel => channel.element()).filter(Boolean), scriptIds: () => (props.openingPreview && props.openingPreview.runtime && props.openingPreview.runtime.scripts || []).map(script => String(script && script.id || "")) }) : function () {};
					hostWindow.addEventListener("message", receive);
                    let openingSubmitted = false;
                    const releaseComposer = props.trustedCardMode && hostWindow.document
                        ? installFrameHostComposer(hostWindow.document, function (node) {
                            const channel = channels.get(visible.token);
                            return Boolean(listener && visible.key === desired.key && node && channel && channel.element() === node);
                        }, function (text) {
                            if (!listener || visible.key !== desired.key) throw new Error("卡片已失效，请重新打开");
                            if (props.openingPreview) {
                                if (openingSubmitted) return;
                                if (typeof props.onSubmitOpening !== "function") throw new Error("开场预览已失效，请重新打开");
                                return Promise.resolve(props.onSubmitOpening(text)).then(function (result) { openingSubmitted = true; return result; });
                            }
                            const executeSlash = configuredSlashExecutor || props.executeSlash;
                            if (!props.sessionId || typeof executeSlash !== "function") throw new Error("当前界面无法触发生成，请刷新页面后重试");
                            return executeSlash("/send " + text + "|/trigger", props.sessionId);
                        }, function (error) { tavernErrorHub.report("开始旅程", error); }) : function () {};

                    const colorsChanged = function () { sendTextColors(); };
                    hostWindow.addEventListener("dsh-tavern-text-colors-changed", colorsChanged);
                    hostWindow.addEventListener("storage", colorsChanged);
					let fontObserver = null;
					if (hostWindow.document && typeof hostWindow.MutationObserver === "function") {
						fontObserver = new hostWindow.MutationObserver(function () { sendFontSize(); });
						[hostWindow.document.documentElement, hostWindow.document.body].filter(Boolean).forEach(function (node) { fontObserver.observe(node, { attributes: true, attributeFilter: ["style", "class", "data-ds-dark-theme", "color-scheme"] }); });
					}
					return function () {
						releaseComposer();
						if (openingArtifacts) {
							for (const channel of channels.values()) {
								const frame = channel.element();
								if (frame) releaseTavernHostJQueryHandlers(hostWindow, frame.contentWindow);
							}
							releaseOpeningInsertions();
							openingArtifacts.dispose();
						}
						if (fontObserver) fontObserver.disconnect();
                        frameSizeObservers.forEach(function (observer) { observer.disconnect(); });
                        frameSizeObservers.clear();
                        frameOverlayObservers.forEach(stop => stop()); frameOverlayObservers.clear();
                        frameVisibility.forEach(stop => stop()); frameVisibility.clear();
                        touchRelay.stop();
                        hostWindow.removeEventListener("dsh-tavern-text-colors-changed", colorsChanged);
                        hostWindow.removeEventListener("storage", colorsChanged);
						listener = null; lifetime++;
						hostWindow.removeEventListener("message", receive); if(composerStop){composerStop();composerStop=null;}
						cancelRuntimeReport();
						for(const document of documents)document.dropSourceCache();documents.clear();
					};
				}
			});
		}

		// Own only placement, never iframe content or story state. moveBefore keeps
		// the browsing context alive; appendChild would silently reset form state.
		function createTavernPanelRegistry() {
			const entries = new Map(), listeners = new Set();
			let snapshot = [], activation = 0;
			function publish() { snapshot = Array.from(entries.values()); listeners.forEach(function (fn) { fn(); }); }
			function move(entry, target) {
				if (!target || entry.node.parentNode === target) return;
				if (typeof target.moveBefore !== "function") throw new Error("当前浏览器不支持保留页面状态的移动，请在原消息中使用此面板。");
				target.moveBefore(entry.node, null);
			}
			return {
				subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
				inspect: function () { return snapshot; },
				register: function (entry) {
					entries.set(entry.id, entry); publish();
					return function () {
						if (entries.get(entry.id) !== entry) return;
						if (entry.node.parentNode !== entry.home && entry.home.isConnected) move(entry, entry.home);
						entries.delete(entry.id); publish();
					};
				},
				pin: function (id, pinned) {
					const entry = entries.get(id); if (!entry) return;
					if (typeof entry.home.moveBefore !== "function") throw new Error("当前浏览器不支持保留页面状态的移动，请在原消息中使用此面板。");
					if (!pinned) move(entry, entry.home);
					entry.pinned = pinned; if (pinned) entry.activation = ++activation; publish();
				},
				dock: function (id, target) { const entry = entries.get(id); if (entry && entry.pinned) move(entry, target); },
				restore: function (id) { const entry = entries.get(id); if (entry && entry.home.isConnected) move(entry, entry.home); }
			};
		}
		const tavernPanelRegistry = createTavernPanelRegistry();

		function installTavernImmersiveMode(button) {
            const header = button?.closest("header");
            if (!header) return { enter() {}, dispose() {} };
            const restore = header.ownerDocument.createElement("button");
            restore.type = "button";
            restore.className = "dsh-tavern-restore-header";
            restore.textContent = "⌄ 显示顶部栏";
            restore.setAttribute("aria-label", "退出沉浸模式，显示顶部栏");
            restore.hidden = true;
            header.before(restore);
            function leave() {
                header.classList.remove("dsh-tavern-immersive-header");
                restore.hidden = true;
                button.focus();
            }
            restore.addEventListener("click", leave);
            return {
                enter() {
                    header.classList.add("dsh-tavern-immersive-header");
                    restore.hidden = false;
                    restore.focus();
                },
                dispose() {
                    header.classList.remove("dsh-tavern-immersive-header");
                    restore.removeEventListener("click", leave);
                    restore.remove();
                }
            };
        }
        function TavernImmersiveAction() {
            const button = React.useRef(null), controller = React.useRef(null);
            React.useEffect(() => {
                controller.current = installTavernImmersiveMode(button.current);
                return () => { controller.current.dispose(); controller.current = null; };
            }, []);
            return React.createElement("button", { ref: button, type: "button", className: "dsh-tavern-btn", title: "隐藏顶部标题和标签栏，可随时恢复", onClick: () => controller.current?.enter() }, "沉浸模式");
        }

		async function expandTavernFrame(root) {
            const frame = root?.querySelector('iframe:not([aria-hidden="true"])');
            try {
                if (!frame) throw new Error("面板尚未加载，请稍后重试。");
                try {
                    if (typeof frame.requestFullscreen === "function") {
                        await frame.requestFullscreen();
                        return;
                    }
                } catch (_) { /* Embedded hosts may deny native fullscreen. */ }
                if (!frame.isConnected) return;
                openTavernPageFullscreen(frame);
            } catch (error) { tavernErrorHub.report("展开大屏", error); }
        }

        let closeTavernPageFullscreen = null;
        function openTavernPageFullscreen(frame) {
            closeTavernPageFullscreen?.();
            const doc = frame.ownerDocument;
            const previousStyle = frame.getAttribute("style");
            const previousPopover = frame.getAttribute("popover");
            const previousFocus = doc.activeElement;
            const close = doc.createElement("button");
            close.type = "button";
            close.className = "dsh-tavern-btn";
            close.textContent = "退出大屏";
            close.style.cssText = "position:fixed;inset:16px 16px auto auto;margin:0;padding:10px 16px;z-index:2147483647;";
            let observer;
            const restore = () => {
                observer?.disconnect();
                if (typeof frame.hidePopover === "function" && frame.matches(":popover-open")) frame.hidePopover();
                if (previousPopover === null) frame.removeAttribute("popover");
                else frame.setAttribute("popover", previousPopover);
                if (previousStyle === null) frame.removeAttribute("style");
                else frame.setAttribute("style", previousStyle);
                close.remove();
                doc.removeEventListener("keydown", onKey);
                if (closeTavernPageFullscreen === restore) closeTavernPageFullscreen = null;
                if (previousFocus?.isConnected) previousFocus.focus();
            };
            const onKey = event => { if (event.key === "Escape") { event.preventDefault(); restore(); } };
            closeTavernPageFullscreen = restore;
            close.addEventListener("click", restore);
            doc.addEventListener("keydown", onKey);
            try {
                // Keep the live iframe in place: reparenting would reload card scripts.
                frame.style.cssText += ";position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;box-sizing:border-box!important;border:0!important;z-index:2147483646!important;";
                if (typeof frame.showPopover === "function") {
                    frame.setAttribute("popover", "manual");
                    frame.showPopover();
                    close.setAttribute("popover", "manual");
                }
                doc.body.append(close);
                if (close.hasAttribute("popover")) close.showPopover();
                close.focus();
                observer = new doc.defaultView.MutationObserver(() => {
                    if (!frame.isConnected || frame.getAttribute("aria-hidden") === "true") restore();
                });
                observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-hidden"] });
            } catch (error) { restore(); throw error; }
        }

		function TavernMessageFrame(props) {
			const homeRef = React.useRef(null);
			const panelKey = React.useRef(null);
			if (!panelKey.current) panelKey.current = "manual-" + Math.random().toString(36).slice(2);
			const panels = React.useSyncExternalStore(tavernPanelRegistry.subscribe, tavernPanelRegistry.inspect);
			const movable = Boolean(props.sessionId && !props.persistent && /<(?:script|iframe|object|embed)\b/i.test(String(props.content || "")));
			const pinned = panels.some(function (entry) { return entry.id === panelKey.current && entry.pinned; });
			const slotRef = React.useRef(null);
			const lifecycleRef = React.useRef(null);
			const frameProps = Object.assign({}, props, { panelId: props.panelId || "message-" + props.turn + "-" + props.partIndex,
				placement: props.persistent || pinned ? "sidebar" : "message" });
			if (!lifecycleRef.current) lifecycleRef.current = createTavernMessageFrameLifecycle(frameProps);
			const lifecycle = lifecycleRef.current;
			const [state, setState] = React.useState(lifecycle.snapshot);
			const visibleDocument = state.visibleDocument;
			const pendingDocument = state.pendingDocument;
			const height = state.height;
			const [activated, setActivated] = React.useState(props.eager === true);
			const [viewportCap, setViewportCap] = React.useState(TAVERN_FRAME_MAX_HEIGHT);
			// The content height is remembered as is; only the shown height follows the screen (Z94).
			const shownHeight = Math.min(height, viewportCap);
			React.useLayoutEffect(function () {
				const node = slotRef.current;
				if (!node) return;
				const view = node.ownerDocument && node.ownerDocument.defaultView || window;
				const update = function () { const next = tavernFrameViewportCap(node, view); setViewportCap(function (previous) { return previous === next ? previous : next; }); };
				update();
				const viewport = tavernFrameScrollViewport(node);
				const observer = viewport && typeof view.ResizeObserver === "function" ? new view.ResizeObserver(update) : null;
				if (observer) observer.observe(viewport);
				// A preparation preview also follows the dialog's other rows (5bb621f2).
				const picker = typeof node.closest === "function" ? node.closest(".dsh-tavern-card-picker") : null;
				if (observer && picker) observer.observe(picker);
				view.addEventListener("resize", update);
				return function () { if (observer) observer.disconnect(); view.removeEventListener("resize", update); };
			}, [pinned, activated]);
			React.useEffect(function () { return lifecycle.start(setState); }, [lifecycle]);
			React.useEffect(function () { lifecycle.update(frameProps); });
            React.useEffect(function(){
                if(activated)lifecycle.resume();else lifecycle.suspend();
            },[activated,lifecycle]);
            React.useEffect(function(){
                if(props.eager===true||props.persistent===true||props.preserveInstance===true||pinned||(!props.manualActivationOnly&&typeof window.IntersectionObserver!=="function")){setActivated(true);return;}
                if(typeof window.IntersectionObserver!=="function")return;
                // Keep observing admitted frames so ageing preserves safe suspension.
                let observer=null,retireTimer=null;
                function cancelRetire(){if(retireTimer!==null)window.clearTimeout(retireTimer);retireTimer=null;}
                const timer=window.setTimeout(function(){
                    if(!slotRef.current)return;
                    observer=new window.IntersectionObserver(function(entries){
                        for(const entry of entries){
                            cancelRetire();
                            if(entry.isIntersecting){if(!props.manualActivationOnly)setActivated(true);}
                            else retireTimer=window.setTimeout(function(){retireTimer=null;if(lifecycle.canSuspend())setActivated(false);},750);
                        }
                    },{rootMargin:"800px 0px"});
                    observer.observe(slotRef.current);
                },120);
                return function(){window.clearTimeout(timer);cancelRetire();observer?.disconnect();};
            },[lifecycle,props.eager,props.persistent,props.preserveInstance,pinned,props.sessionId,props.manualActivationOnly]);
			function renderFrame(document, hidden) {
				if (!document) return null;
				const pendingHeight = document.height || height;
				const frame = {
					key: document.token,
					ref: document.ref,
					className: "dsh-tavern-message-frame",
                    'data-dsh-tavern-frame-token':document.token,
					title: hidden ? "正在准备人物卡消息界面" : "人物卡消息界面",
					"aria-hidden": hidden || undefined,
					"data-dsh-tavern-content-height": document.height,
					allow: "fullscreen", allowFullScreen: true,
                    referrerPolicy: "no-referrer",
					loading: "lazy",
					srcDoc: document.html,
					style: hidden
						? { position: "absolute", left: 0, top: 0, width: "100%", height: pendingHeight + "px", opacity: 0, pointerEvents: "none" }
						: { height: shownHeight + "px", overflow: height > shownHeight || height >= TAVERN_FRAME_MAX_HEIGHT ? "auto" : "hidden" }
				};
				return document.trustedCardMode ? React.createElement("iframe", frame) : renderTavernIsolatedFrame(frame);
			}
			React.useLayoutEffect(function () {
				if (!movable || !slotRef.current || !homeRef.current) return;
				return tavernPanelRegistry.register({ id: panelKey.current, sessionId: props.sessionId,
					turn: props.turn, title: "第 " + props.turn + " 轮 · 面板 " + (Number(props.partIndex) + 1),
					node: slotRef.current, home: homeRef.current, pinned: false });
			}, [movable, props.sessionId, props.content]);
			// Z96: the card's start continues by itself once MVU's initial variables arrive.
			const waitingNotice = activated && visibleDocument && visibleDocument.mvuWaiting ? React.createElement("div", { key: "mvu-opening-wait", className: "dsh-tavern-frame-wait-notice", role: "status" }, "正在等待 MVU 初始化，完成后自动开始") : null;
			const frames = activated ? [renderFrame(visibleDocument, false), renderFrame(pendingDocument, true), waitingNotice] : null;
			return React.createElement("div", null,
                visibleDocument?.refreshNotice ? React.createElement('div',{role:'status','data-dsh-status-refresh-notice':true,className:'dsh-tavern-frame-wait-notice',style:{position:'static',transform:'none',maxWidth:'none',borderRadius:'8px',marginBottom:'8px'}},visibleDocument.refreshNotice) : null,
                props.manualActivationOnly === true && !activated ? React.createElement("button", {type:"button",className:"dsh-tavern-btn",'data-dsh-tavern-resume-html':true,onClick:()=>setActivated(true)}, "展开并运行此轮 HTML") : null,
                React.createElement("button", {type:"button",className:"dsh-tavern-btn",disabled:!visibleDocument,onClick:()=>expandTavernFrame(slotRef.current)}, "展开大屏"),
				movable ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: function () {
					try { setActivated(true); tavernPanelRegistry.pin(panelKey.current, !pinned); }
					catch (error) { tavernErrorHub.report("固定面板", error); }
				} }, pinned ? "返回原消息" : "固定到右侧") : null,
				React.createElement("div", { ref: homeRef },
					React.createElement("div", { ref: slotRef, className: "dsh-tavern-message-frame-slot", style: { position: "relative", height: shownHeight + "px" } }, frames)));

		}

		function tavernTurnViewIndex(view) {
			const cache = tavernTurnViewIndex.cache || (tavernTurnViewIndex.cache = new WeakMap());
			if (view && cache.has(view)) return cache.get(view);
			const index = { projections: new Map(), receipts: new Map(), users: new Map(), latestProjectionTurn: 0 };
			if (!view || typeof view !== "object") return index;
			for (const item of Array.isArray(view.replyProjections) ? view.replyProjections : []) {
				const turn = Number(item && item.turn);
				index.projections.set(turn, item);
				index.latestProjectionTurn = Math.max(index.latestProjectionTurn, turn || 0);
			}
			for (const item of Array.isArray(view.mvuReceipts) ? view.mvuReceipts : []) index.receipts.set(Number(item && item.turn), item && item.receipt || null);
			for (const item of Array.isArray(view.userProjections) ? view.userProjections : []) if (item && !index.users.has(Number(item.turn))) index.users.set(Number(item.turn), item);
			// Published views are immutable snapshots. Weak ownership releases closed chats.
			cache.set(view, index);
			return index;
		}
		function tavernProjectionForTurn(view, turn) {
			if (!view || !isPlayMode(view.mode)) return null;
			const projection = tavernTurnViewIndex(view).projections.get(Number(turn));
			return projection && (Number(projection.version) === 1 || Number(projection.version) === 2) ? projection : null;
		}

		function tavernStoryTurnForDshTurn(view, turn) {
			const mappings = view && view.regeneratedDshTurns && typeof view.regeneratedDshTurns === "object" ? view.regeneratedDshTurns : {};
			for (const storyTurn of Object.keys(mappings)) {
				if (Number(mappings[storyTurn]) === Number(turn)) return Number(storyTurn);
			}
			return Number(turn);
		}

		function tavernNativeMessageState(view, data, fallbackTurn) {
			const visibility = view && isPlayMode(view.mode) && view.nativeHistoryVisibility;
			const node = data.finalNode || data;
			let source = node.source;
			if (source && source.form === "notice" && typeof source.summary === "string" && source.summary.startsWith("dsh-tavern/source-v1:")) {
				try { const decoded = JSON.parse(source.summary.slice("dsh-tavern/source-v1:".length)); if (decoded.kind === "plugin" && decoded.plugin === source.plugin) source = decoded; } catch (_) {}
			}
			if (Array.isArray(node.content) && node.content.length === 0 && source && source.kind === "plugin" &&
				(source.plugin === "dsh-tavern-trigger" || source.plugin === "dsh-tavern-regen" && source.inputKind === "trigger")) return { hidden: true, turn: fallbackTurn };
			if (!visibility || data.status === "running") return { hidden: false, turn: fallbackTurn };
			const mapped = node.messageId ? visibility.messageTurns && visibility.messageTurns[node.messageId] : visibility.userTurns && visibility.userTurns[node.seq];
			return { hidden: (visibility.removedSeqs || []).includes(node.seq), turn: Number(mapped) > 0 ? Number(mapped) : fallbackTurn };
		}

		function tavernMvuReceiptForTurn(view, turn) {
			return tavernTurnViewIndex(view).receipts.get(Number(turn)) || null;
		}

		function TavernMvuReceipt(props) {
			const h = React.createElement;
			const [retrying, setRetrying] = React.useState(false);
			const receipt = props.receipt || {};
			const changes = Array.isArray(receipt.changes) ? receipt.changes : [];
			// MVU display/delta mirrors and schema maintenance stay in receipts for diagnostics,
			// but are not extra gameplay changes worth showing to players.
			const sideEffects = (Array.isArray(receipt.sideEffects) ? receipt.sideEffects : []).filter(function (change) {
				return !/^\/(?:delta_data|display_data|schema)(?:\/|$)/.test(String(change && change.path || ""));
			});
			const failures = Array.isArray(receipt.failures) ? receipt.failures : [];
			const status = ["pending", "updated", "partial", "error", "stale", "interrupted", "unchanged"].includes(receipt.status) ? receipt.status : "unchanged";
			const sideEffectSuffix = sideEffects.length > 0 ? " · 人物卡联动 " + sideEffects.length + " 项" : "";
			const labels = {
				pending: "变量结算中…",
				interrupted: "变量结算已中断",
				updated: (changes.length > 0 ? "变量已更新 · " + changes.length + " 项" : "变量已更新 · 旧记录无明细") + sideEffectSuffix,
				partial: "变量部分更新 · " + changes.length + " 项成功 · " + failures.length + " 项失败" + sideEffectSuffix,
				error: "变量更新失败 · " + failures.length + " 项" + sideEffectSuffix,
				stale: "变量结算已过期，未覆盖当前状态",
				unchanged: (sideEffects.length > 0 ? "Agent 未更新变量" : "本轮变量未更新") + sideEffectSuffix
			};
			const operationLabels = { set: "设置", replace: "设置", add: "新增", delta: "增减", insert: "新增", delete: "删除", remove: "删除", move: "移动" };
			const summary = h("div", { className: "dsh-tavern-mvu-receipt-summary" }, h("span", { className: "dsh-tavern-mvu-receipt-dot" }), h("span", null, labels[status]));
			async function retry() {
				if (retrying) return;
				setRetrying(true);
				try {
					await rpc("retrySettlement", { turn: props.turn }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
				} catch (error) { tavernErrorHub.report("重试变量结算", error); }
				finally { setRetrying(false); }
			}
			const retryButton = props.canRetry === true && (status === "error" || status === "stale" || status === "interrupted" || status === "partial")
				? h("button", { type: "button", className: "dsh-tavern-mvu-retry", disabled: retrying, onClick: retry }, retrying ? "重试中…" : "重试变量结算")
				: null;
			const hasDetails = String(receipt.summary || "") !== "" || changes.length > 0 || sideEffects.length > 0 || failures.length > 0 || retryButton;
			if (!hasDetails) return h("div", { className: "dsh-tavern-mvu-receipt", "data-status": status }, summary);
			return h("details", { className: "dsh-tavern-mvu-receipt", "data-status": status },
				h("summary", { className: "dsh-tavern-mvu-receipt-summary" }, h("span", { className: "dsh-tavern-mvu-receipt-dot" }), h("span", null, labels[status])),
				h("div", { className: "dsh-tavern-mvu-receipt-body" },
					receipt.summary ? h("div", { className: "dsh-tavern-mvu-receipt-reason" }, "原因：" + String(receipt.summary)) : null,
					changes.map(function (change, index) { return h("div", { key: "change:" + index, className: "dsh-tavern-mvu-change" },
						h("div", { className: "dsh-tavern-mvu-change-path" }, (operationLabels[change.operation] || "更新") + " " + String(change.path || "/")),
						h("div", { className: "dsh-tavern-mvu-change-values" }, String(change.before) + " → " + String(change.after))
					); }),
					sideEffects.length > 0 ? h("div", { className: "dsh-tavern-mvu-side-effect-title" }, "人物卡脚本联动") : null,
					sideEffects.map(function (change, index) { return h("div", { key: "side-effect:" + index, className: "dsh-tavern-mvu-change", "data-origin": "card-script" },
						h("div", { className: "dsh-tavern-mvu-change-path" }, (operationLabels[change.operation] || "更新") + " " + String(change.path || "/")),
						h("div", { className: "dsh-tavern-mvu-change-values" }, String(change.before) + " → " + String(change.after))
					); }),
					failures.map(function (failure, index) {
						const operation = operationLabels[failure.operation] || String(failure.operation || "操作");
						const path = String(failure.path || failure.command || "/");
						return h("div", { key: "failure:" + index, className: "dsh-tavern-mvu-failure" }, "失败：" + operation + " " + path + "：" + String(failure.message || "未知错误"));
					}),
					(status === "error" || status === "partial") && Array.isArray(receipt.runtimeDiagnostics) ? receipt.runtimeDiagnostics.filter(function (item) { return item && item.message && ["warn", "error"].includes(item.level); }).slice(-3).map(function (item, index) { return h("div", { key: "runtime:" + index, className: "dsh-tavern-mvu-failure" }, "运行时：" + String(item.message)); }) : null,
					retryButton
				)
			);
		}

		function htmlPartHasPresentation(value) {
			const source = String(value || "").trim();
			if (!source) return false;
			if (/<(?:script|style|link|iframe|object|embed|img|picture|video|audio|canvas|svg|br|hr|input|button|select|textarea|progress|meter)\b/i.test(source)) return true;
			const withoutComments = source.replace(/<!--[\s\S]*?-->/g, "");
			if (withoutComments.replace(/<[^>]*>/g, "").trim() !== "") return true;
			const openingTags = withoutComments.match(/<[a-z][\w:-]*(?:\s[^<>]*?)?\/?\s*>/gi) || [];
			return openingTags.some(function (tag) {
				return /^<[a-z][\w:-]*\s+[^>]*>/i.test(tag) && !/^<[a-z][\w:-]*\s*\/?>$/i.test(tag);
			});
		}

		function projectionPartsOf(projection) {
			if (!projection) return [];
			if (Array.isArray(projection.parts)) return projection.parts.filter(function (part) {
				if (!part) return false;
				if (part.kind === "choices") return Array.isArray(part.choices) && part.choices.length > 0;
				if (part.kind === "multicolor-input") return Boolean(part.text);
				if (part.kind !== "markdown" && part.kind !== "html") return false;
				if (part.kind === "html") return htmlPartHasPresentation(part.content !== undefined ? part.content : part.html || "");
				return String(part.text || "").trim() !== "";
			});
			if (projection.mode === "html" || projection.mode === "rich") {
				const content = String(projection.html || projection.text || "");
				return htmlPartHasPresentation(content) ? [{ kind: "html", content: content }] : [];
			}
			return [{ kind: "markdown", text: String(projection.text || "") }];
		}

		function renderTavernProjection(projection, options) {
			const h = React.createElement;
			const parts = projectionPartsOf(projection);
			if (options.openingPreview && options.openingPreview.runtime) {
				const content = '<div id="chat"><div class="mes" mesid="0" is_user="false"><div class="mes_text">' + (options.openingPreview.messageHtml !== undefined ? options.openingPreview.messageHtml : parts.map(function (part) {
					if (part.kind === "html") return String(part.content !== undefined ? part.content : part.html || "");
					return '<div class="dsh-tavern-plain-text">' + String(part.text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + '</div>';
				}).join("\n")) + '</div></div></div>';
				return h(TavernMessageFrame, Object.assign({}, options, { key: "opening-runtime", content: content, partIndex: 0, eager: options.eagerFrame }));
			}
			return parts.map(function (part, index) {
				if (part.kind === "choices") return h(NativeTavernChoices, { key: index, choices: part.choices, sessionId: options.sessionId });
				if (part.kind === "multicolor-input") return options.colorful === false
					? h(TavernPlainText, { key: index, text: part.text })
					: h(NativeMulticolorInput, { key: index, text: part.text, sessionId: options.sessionId });
				if (part.kind === "markdown") return h(TavernColoredMarkdown, { key: index, foldCode:options.foldCode, text: String(part.text || ""), streaming: options.streaming, labels: { code: options.codeLabels, footnotes: "脚注" }, codeLabels: options.codeLabels, fileMentions: options.mentions });
				const content = String(part.content !== undefined ? part.content : part.html || "");
				return h(TavernMessageHtmlGate, { key: String(options.sessionId) + ":" + options.turn + ":" + index, turn: options.turn, streaming: options.streaming, openingPreview: options.openingPreview, recentStoryTurns: options.htmlRecentStoryTurns, openingStoryTurns: options.htmlOpeningStoryTurns, legacyAutomatic: options.legacyHtmlAutomatic, frameProps: { content: content, onBodyReady: options.onBodyReady, sessionId: options.sessionId, turn: options.turn, partIndex: index, helperContext: options.helperContext, openingPreview: options.openingPreview, onSelectOpening: options.onSelectOpening, onSubmitOpening: options.onSubmitOpening, trustedCardMode: options.trustedCardMode, eager: options.eagerFrame, executeSlash: options.executeSlash } });
			});
		}

		function renderTavernAssistantBlocks(input) {
			const h = React.createElement;
			const blocks = Array.isArray(input.blocks) ? input.blocks : [];
			const translate = typeof input.t === "function" ? input.t : function (key, values) {
				if (key === "copy") return "复制";
				if (key === "copied") return "已复制";
				if (key === "message.stopped") return "已停止";
				if (key === "message.unknownBlock") return "未知消息块";
				if (key === "json.truncated") return "内容过长（共 " + String(values && values.total || 0) + " 项）";
				return key;
			};
			const codeLabels = { copyLabel: translate("copy"), copiedLabel: translate("copied") };
			const rendered = [];
            const textIndexes=blocks.map((block,index)=>block?.kind==='text'?index:-1).filter(index=>index>=0);
            const groupedDisplay=!!input.projection || textIndexes.every((index,at)=>!at||index===textIndexes[at-1]+1);
            const displayKey=groupedDisplay && input.displayedMessage && JSON.stringify([input.displayedMessage.sessionId,input.displayedMessage.messageId,input.displayedMessage.lifecycleRevision,input.displayedMessage.bodyId,input.displayedMessage.swipeId,input.projection?.displayText ?? textIndexes.map(index=>String(blocks[index].text||''))]);
			let projected = false;
			for (let index = 0; index < blocks.length; index += 1) {
				const block = blocks[index];
				if (!block) continue;
				if (block.kind === "text") {
					if (input.projection && projected) continue;
                    if(groupedDisplay && !input.projection && index!==textIndexes[0])continue;
					const projection = input.projection;
                    // Preserve the same wrapper, text key and Markdown component from the
                    // first delta through the final, possibly later, display projection.
                    const markdown = (part,key) => h(TavernColoredMarkdown,{key,foldCode:input.foldCode,text:String(blocks[part].text||''),streaming:input.streaming,labels:{code:codeLabels,footnotes:'脚注'},codeLabels,fileMentions:input.mentions});
                    if (!groupedDisplay) rendered.push(markdown(index,index));
                    else {
                        const parts = projection && renderTavernProjection(projection, {
                            streaming:input.streaming,foldCode:input.foldCode,codeLabels,mentions:input.mentions,
                            sessionId:input.sessionId,turn:input.turn,helperContext:input.helperContext,
                            trustedCardMode:input.trustedCardMode,eagerFrame:input.eagerFrame,
                            htmlRecentStoryTurns:input.htmlRecentStoryTurns,htmlOpeningStoryTurns:input.htmlOpeningStoryTurns,
                            legacyHtmlAutomatic:input.legacyHtmlAutomatic,executeSlash:input.executeSlash,onBodyReady:input.onBodyReady
                        });
                        const identity = input.displayedMessage && {...input.displayedMessage,key:displayKey};
                        const waiting = input.onBodyReady && parts?.length && parts.every(part=>part.type===TavernMessageHtmlGate);
                        const children = !parts ? textIndexes.map(markdown) : waiting ? [...textIndexes.map(markdown),...parts] : parts;
                        rendered.push(h(TavernDisplayedMessage,{key:'body',identity},children));
                    }
					projected = true;
					continue;
				}
				if (block.kind === "reasoning") {
					rendered.push(h("details", { key: index, className: "dsh-tavern-assistant-reasoning", open: input.streaming && index === blocks.length - 1 }, h("summary", null, input.streaming && index === blocks.length - 1 ? "思考中…" : "思考过程"), h("pre", null, String(block.text || ""))));
					continue;
				}
				if (block.kind === "image") {
					const start = index;
					const group = [block];
					while (index + 1 < blocks.length && blocks[index + 1] && blocks[index + 1].kind === "image") { group.push(blocks[index + 1]); index += 1; }
					rendered.push(h(React.Fragment, { key: start }, input.renderMessageImages({ images: group.map(function (item) { return { attachment: item.attachment }; }), align: "start" })));
					continue;
				}
				if (block.kind !== "tool-call") rendered.push(h(DshUi.JsonBlock, { key: index, label: translate("message.unknownBlock"), payload: block.block || block, truncatedLabel: function (total) { return translate("json.truncated", { total: total }); } }));
			}
			if (input.projection && !projected) {
				rendered.push(h(React.Fragment, { key: "projection" }, renderTavernProjection(input.projection, { streaming: false, foldCode:input.foldCode, codeLabels: codeLabels, mentions: input.mentions, sessionId: input.sessionId, turn: input.turn, helperContext: input.helperContext, trustedCardMode: input.trustedCardMode, eagerFrame: input.eagerFrame, htmlRecentStoryTurns: input.htmlRecentStoryTurns, htmlOpeningStoryTurns: input.htmlOpeningStoryTurns, legacyHtmlAutomatic: input.legacyHtmlAutomatic, executeSlash: input.executeSlash })));
			}
            if(input.displayedMessage&&!groupedDisplay)rendered.push(h('span',{key:'display-unavailable',role:'status','data-dsh-display-state':'unavailable'},'正文包含非连续文字片段，暂不支持脚本显示改写'));
			if (input.interrupted) rendered.push(h("span", { key: "stopped", className: "dsh-tavern-assistant-stopped" }, translate("message.stopped")));
			return rendered;
		}

		function userContentParts(content) {
			const texts = [];
			const images = [];
			const rest = [];
			for (const block of Array.isArray(content) ? content : []) {
				if (block && block.type === "text" && typeof block.text === "string") texts.push(block.text);
				else if (block && block.type === "image" && block.attachment !== undefined) images.push({ attachment: block.attachment });
				else if (block) rest.push(block);
			}
			return { text: texts.join(""), images: images, rest: rest };
		}

		function tavernUserTextForTurn(view, turn, content) {
			const fallback = userContentParts(content).text;
			const sources = view && view.inputSources;
			const key = String(Number(turn) || 0);
			if (!sources || !Object.prototype.hasOwnProperty.call(sources, key)) return fallback;
			return String(sources[key] === undefined || sources[key] === null ? "" : sources[key]);
		}

		function createTavernFrameSlashExecutor(ctx, hostWindow, callRpc) {
			hostWindow = hostWindow || window;
			callRpc = callRpc || rpc;
			return function (line, sessionId, options) {
				const draftMatch = /^\/setinput(?: ([\s\S]*))?$/.exec(String(line || ""));
				const match = /^\/send\s+([\s\S]+)\|\s*\/trigger(?:\s+await=(?:true|false))?\s*$/.exec(String(line || ""));
				const triggerOnly = /^\/trigger(?:\s+await=(?:true|false))?\s*$/.test(String(line || ""));
				if (!draftMatch && !triggerOnly && (!match || !match[1].trim())) return Promise.reject(new Error("消息界面只允许调用 /setinput、/trigger 或 /send …|/trigger"));
                // Opening submissions require the host's attributed turn audit,
                // including errors/cancellation/save failures, before completion.
                if (match && options && options.verifyResult === true) return Promise.resolve(callRpc("startTavernTrigger", { text: match[1] }, sessionId));
				const actx = ctx.sessions.scope(sessionId);
				const conversation = ctx.get("conversation");
				if (!actx || !conversation) return Promise.reject(new Error("当前对话输入框不可用"));
				const input = conversation.input.for(actx);
				if (draftMatch) { input.setDraft(draftMatch[1] || ""); return Promise.resolve({ drafted: true }); }
				const sessions = ctx.sessions.list;
				return new Promise(function (resolve, reject) {
					let observedRun = false;
					let settled = false;
					let stop = function () {};
					let timer = null;
					function finish(error) {
						if (settled) return;
						settled = true;
						hostWindow.clearTimeout(timer);
						stop();
						if (error) reject(error); else resolve({ submitted: true });
					}
					function inspect() {
						const summary = sessions.getSnapshot().byId[sessionId];
						if (!summary) { finish(new Error("当前对话已关闭")); return; }
						if (summary.running === true) observedRun = true;
						else if (observedRun) finish();
					}
					if (!triggerOnly) stop = sessions.subscribe(inspect);
					timer = hostWindow.setTimeout(function () { finish(new Error("等待开局生成完成超时")); }, 15 * 60 * 1000);
					try {
						if (triggerOnly) {
							// The host attributes an empty command turn and reports this turn's result.
							Promise.resolve(callRpc("startTavernTrigger", {}, sessionId)).then(function () { finish(); }, finish);
						} else {
							input.setDraft(match[1]);
							input.submit("queue");
						}
						if (!triggerOnly) inspect();
					} catch (error) { finish(error); }
				});
			};
		}

		const tavernSessionTransition = (function () {
			let active = null;
			const listeners = new Set();
			function publish(next) {
				if (active === next) return;
				active = next;
				listeners.forEach(function (listener) { listener(); });
			}
			return {
				begin: function (preview) { publish(preview && typeof preview === "object" ? preview : {}); },
				end: function () { publish(null); },
				getSnapshot: function () { return active; },
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; }
			};
		})();

		const tavernConversationForkRequests = (function () {
			let handler = null;
			return Object.freeze({
				bind: function (next) {
					handler = next;
					return function () { if (handler === next) handler = null; };
				},
				request: function (input) {
					if (typeof handler !== "function") return Promise.reject(new Error("分叉功能尚未就绪，请刷新页面后重试"));
					return Promise.resolve(handler(input));
				}
			});
		})();

		function createTavernAssistantRendererFeatureModule() {
			function TavernContextNodeView(props) {
				const data = props.node.data;
				if (data.source && data.source.plugin === "dsh-tavern-helper") return React.createElement(TavernUserNodeView, props);
				// Keep private Tavern metadata in trajectory/request inspection.
				if (data.source && data.source.kind === "plugin" && String(data.source.plugin).startsWith("dsh-tavern")) return null;
				const storySummary = Boolean(data.source?.compactionId) && (data.content || []).some(block => block?.type === "text" && String(block.text || "").startsWith("【剧情摘要说明】"));
				return React.createElement("details", { className: "dsh-tavern-context" + (storySummary ? " dsh-tavern-story-summary" : "") },
					React.createElement("summary", null, storySummary ? "剧情摘要 · 分卷与保留原文" : (data.source && data.source.plugin || "上下文")),
					React.createElement(TavernPlainText, { text: userContentParts(data.content).text }));
			}
			function TavernUserNodeView(props) {
				const data = props.node.data;
				const location = props.node.location;
				const turnRef = location && (location.kind === "turn" || location.kind === "step") ? location.turn : null;
				const dshTurn = turnRef ? Number(turnRef.turn) : 0;
				const liveState = useLiveTavernView(props.sessionId, String(data.time || ""));
				const nativeMessage = tavernNativeMessageState(liveState.view, data, dshTurn);
				const turn = nativeMessage.turn;
				const parts = userContentParts(data.content);
				const text = tavernUserTextForTurn(liveState.view, turn, data.content);
				const userProjection = tavernTurnViewIndex(liveState.view).users.get(turn);
				const userDisplay = userProjection
					? renderTavernProjection(userProjection, { foldCode:tavernCocktailFoldsCode(liveState.view), colorful: liveState.view.presetControls && liveState.view.presetControls.colorful, sessionId: props.sessionId, turn: turn, helperContext: liveState.view.tavernHelper, trustedCardMode: liveState.view.tavernRuntimePolicy && liveState.view.tavernRuntimePolicy.trustedCardMode })
					: React.createElement(TavernPlainText, { text: text });
				const [copied, setCopied] = React.useState(false);
				const copyTimer = React.useRef(null);
				React.useEffect(function () { return function () { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current); }; }, []);
				function copy() {
					DshUi.writeClipboard(text).then(function (ok) {
						if (!ok) return;
						setCopied(true);
						if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
						copyTimer.current = window.setTimeout(function () { copyTimer.current = null; setCopied(false); }, 1000);
					});
				}
				if (nativeMessage.hidden) return null;
				const renderedImages = parts.images.length > 0 ? props.renderMessageImages({ images: parts.images, align: "end" }) : null;
				const extras = parts.rest.map(function (block, index) {
					return React.createElement("div", { key: index, className: "dsh-tavern-user-extra" }, React.createElement(DshUi.JsonBlock, { label: typeof props.t === "function" ? props.t("message.extraBlock") : "附加内容", payload: block, truncatedLabel: function (total) { return "内容过长（共 " + String(total) + " 项）"; } }));
				});
				const time = Number.isFinite(Number(data.time)) ? new Date(Number(data.time)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
				return React.createElement("div", { className: "dsh-tavern-user-row" },
					React.createElement("div", { className: "dsh-tavern-user-stack" }, renderedImages, (text !== "" || extras.length > 0) ? React.createElement("div", { className: "dsh-tavern-user-bubble" }, userDisplay, extras) : null),
					React.createElement("div", { className: "dsh-tavern-user-actions" }, React.createElement(TavernUserInputEditor,{sessionId:props.sessionId,turn:turn,useSession:props.useSession}), time ? React.createElement("span", null, time) : null, React.createElement(DshUi.Tooltip, { label: copied ? "已复制" : "复制", side: "bottom" }, React.createElement("button", { type: "button", className: "dsh-tavern-user-copy", "aria-label": copied ? "已复制" : "复制", onClick: copy }, React.createElement(copied ? DshUi.IconCheckOutlineRegular : DshUi.IconCopyOutlineRegular, null))))
				);
			}
			function openSceneImagePreview(url, opener) {
				const dialog = document.createElement("dialog");
				dialog.className = "dsh-tavern-image-preview";
				dialog.setAttribute("aria-label", "场景插画预览");
				const close = document.createElement("button");
				close.type = "button";
				close.textContent = "缩小并返回 ×";
				close.setAttribute("aria-label", "缩小并返回");
				const image = document.createElement("img");
				image.src = url;
				image.alt = "放大的场景插画";
				close.addEventListener("click", function () { dialog.close(); });
				dialog.addEventListener("click", function (event) { if (event.target === dialog) dialog.close(); });
				dialog.addEventListener("close", function () { dialog.remove(); if (opener && opener.isConnected) opener.focus(); }, { once: true });
				dialog.append(close, image);
				document.body.append(dialog);
				dialog.showModal();
				close.focus();
			}
			function SceneIllustration(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
				const state = useSceneImageRecord(props.sessionId, props.turn);
				const [error, setError] = React.useState("");
				const [selected, setSelected] = React.useState("");
			const [refreshes, setRefreshes] = React.useState({});
				const [busy, setBusy] = React.useState(false);
				const [adjusting, setAdjusting] = React.useState(false);
				const [instruction, setInstruction] = React.useState("");
				const [referenceDraft, setReferenceDraft] = React.useState(null);
				const requestRef = React.useRef(null);
				const versions = state && state.versions || [];
				const version = versions.find(function (item) { return item.id === selected; }) || versions[versions.length - 1];
				const index = version ? versions.findIndex(function (item) { return item.id === version.id; }) : -1;
				const lastId = versions.length ? versions[versions.length - 1].id : "";
				React.useEffect(function () { setSelected(lastId); setError(""); }, [lastId]);
				React.useEffect(function () {
					if (state && ["failed", "cancelled"].includes(state.status) && state.kind === "adjust" && state.instruction) {
						setSelected(state.baseVersionId); setInstruction(state.instruction); setAdjusting(true);
					}
				}, [state && state.requestId, state && state.status]);
				function notify() { window.dispatchEvent(new CustomEvent("dsh-tavern-image-changed", { detail: { sessionId: props.sessionId } })); }
				async function retrySave() {
					if (busy || !state || state.status === "running") return;
					setBusy(true); setError("");
					try { await rpc("retrySceneImageSave", { turn: props.turn, key: state.key, requestId: state.requestId }, props.sessionId); }
					catch (e) { setError(String(e.message || e)); }
					finally { setBusy(false); notify(); }
				}
				async function cancelImage() {
					if (busy || !state || state.status !== "running" || state.cancelRequestedAt) return;
					setBusy(true); setError("");
					try { await rpc("cancelSceneImage", { turn: props.turn, key: state.key, requestId: state.requestId }, props.sessionId); }
					catch (e) { setError(String(e.message || e)); }
					finally { setBusy(false); notify(); }
				}
				async function generate(kind) {
				const reusable = requestRef.current && !(state && requestRef.current.id === state.requestId && ["failed", "cancelled", "idle"].includes(state.status));
				const clickId = reusable && requestRef.current.signature === kind + ":" + (version && version.id) + ":" + instruction ? requestRef.current.id : sceneImageRequestId();
				recordImageInteraction(props.sessionId, props.turn, clickId, "click");
					if ((!version && kind !== "generate") || busy || state.status === "running" || state.recovery === "save") { recordImageInteraction(props.sessionId, props.turn, clickId, "blocked", "busy-or-existing"); return; }
					const confirmNewRequestId = (await sceneImagePurchaseConfirmation(state, askConfirm));
					if (confirmNewRequestId === false) { recordImageInteraction(props.sessionId, props.turn, clickId, "cancelled", "confirmation"); return; }
					if (requestRef.current && requestRef.current.id === state.requestId && ["failed", "cancelled", "idle"].includes(state.status)) requestRef.current = null;
					setBusy(true); setError("");
					const signature = kind + ":" + (version && version.id) + ":" + instruction;
					if (!requestRef.current || requestRef.current.signature !== signature) requestRef.current = { signature: signature, id: clickId };
					try {
						await rpc("generateSceneImage", { turn: props.turn, key: state.key, kind: kind, versionId: version && version.id, instruction: kind === "adjust" ? instruction : "", requestId: requestRef.current.id, confirmNewRequestId: confirmNewRequestId }, props.sessionId);
						requestRef.current = null; setAdjusting(false); setInstruction("");
					} catch (e) { setError(String(e.message || e)); }
					finally { setBusy(false); notify(); }
				}
				async function removeImage() {
					if (!version || locked || !(await askConfirm("删除这张图片？删除后可以重新生成。"))) return;
					setBusy(true); setError("");
					try {
						await rpc("removeSceneImage", { turn: props.turn, key: state.key, versionId: version.id }, props.sessionId);
						setSelected(""); setAdjusting(false); setReferenceDraft(null); setInstruction(""); requestRef.current = null;
					} catch (e) { setError(String(e.message || e)); }
					finally { setBusy(false); notify(); }
				}
				function openReference() {
					const people = version.referencePeople || [];
					setReferenceDraft({ key: state.key, versionId: version.id, gateway: state.reference.gateway, service: state.reference.service, personId: version.referenceSingle && people.length === 1 ? people[0].id : "" });
				}
				async function setReference(enabled, personId) {
					if (!version || locked) return;
					if (enabled && (!referenceDraft || referenceDraft.key !== state.key || referenceDraft.versionId !== version.id || !referenceDraft.personId)) return;
					setBusy(true); setError("");
					try { await rpc("setSceneImageReference", { turn: props.turn, key: state.key, versionId: version.id, consent: enabled ? referenceDraft.gateway : state.reference.gateway, personId: enabled ? referenceDraft.personId : personId, enabled: enabled }, props.sessionId); setReferenceDraft(null); }
					catch (e) { setError(String(e.message || e)); }
					finally { setBusy(false); notify(); }
				}
				const url = version ? "/api/dsh-tavern/scene-image?" + new URLSearchParams({ sessionId: props.sessionId, turn: String(props.turn), key: state.key, versionId: version.id }).toString() : "";
				if (!state || state.status === "idle" && !state.hasDeletedImages) return null;
				const locked = busy || state.status === "running" || state.recovery === "save";
				const referencePeople = version && version.referencePeople || [];
				const referenceBindings = state.reference && state.reference.bindings ? state.reference.bindings.filter(function (binding) { return version && binding.versionId === version.id; }) : [];
				const canBindReference = state.enabled && state.reference && state.reference.supported && referencePeople.length > 0;
				const showReference = referenceDraft && version && referenceDraft.key === state.key && referenceDraft.versionId === version.id;
				return React.createElement("div", { className: "dsh-tavern-illustration" },
					url ? React.createElement("a", { href: url, "aria-label": "放大场景插画", onClick: function (event) { event.preventDefault(); openSceneImagePreview(url, event.currentTarget); } }, React.createElement("img", { src: url, alt: "本段场景插画", loading: "lazy", onError: function () { setError("图片加载失败，请刷新后重试"); } })) : null,
					version ? React.createElement("div", { className: "dsh-tavern-image-actions" },
						React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: locked, onClick: removeImage }, "删除图片"),
						versions.length > 1 ? React.createElement(React.Fragment, null,
							React.createElement("button", { type: "button", className: "dsh-tavern-btn", "aria-label": "上一张插图", disabled: index <= 0, onClick: function () { setSelected(versions[index - 1].id); } }, "‹"),
							React.createElement("span", null, String(index + 1) + " / " + String(versions.length)),
							React.createElement("button", { type: "button", className: "dsh-tavern-btn", "aria-label": "下一张插图", disabled: index >= versions.length - 1, onClick: function () { setSelected(versions[index + 1].id); } }, "›")
						) : null,
						state.enabled ? React.createElement(React.Fragment, null,
							React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: locked, onClick: function () { setAdjusting(true); } }, "重画")
						) : null
					) : null,
					!version && state.hasDeletedImages && state.enabled ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: locked, onClick: function () { return generate("generate"); } }, "重新生图") : null,
					canBindReference || referenceBindings.length ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: locked, onClick: openReference }, referenceBindings.length ? "管理造型参考" : "用作造型参考") : null,
					version && state.enabled && version.profile && version.profile !== state.profile ? React.createElement("span", { role: "status" }, "将按新渠道重新整理画面，可能产生文字模型费用。") : null,
					state.referenceWarning || state.reference && state.reference.warning ? React.createElement("span", { role: "status" }, state.referenceWarning || state.reference.warning) : null,
					showReference ? React.createElement("div", { className: "dsh-tavern-image-adjust dsh-tavern-image-reference", role: "region", "aria-label": "造型参考" },
						canBindReference ? React.createElement(React.Fragment, null,
							React.createElement("label", null, "参考人物", React.createElement("select", { value: referenceDraft.personId, disabled: locked, onChange: function (event) { setReferenceDraft(Object.assign({}, referenceDraft, { personId: event.target.value })); } },
								React.createElement("option", { value: "" }, "请选择图中人物"),
								referencePeople.map(function (person) { return React.createElement("option", { key: person.id, value: person.id }, person.name + (person.description ? " · " + person.description : "") + (referencePeople.filter(function (other) { return other.name === person.name; }).length > 1 ? " · " + person.id.slice(-8) : "")); })
							)),
							React.createElement("p", null, "确认图片中的所选人物。整张图会发送给：" + referenceDraft.service + "。从当前游戏进度起用于该人物的造型参考，不自动绑定其他人；仅辅助外貌一致，不保证锁脸，也不沿用旧服装。"),
							referenceDraft.gateway !== state.reference.gateway ? React.createElement("p", { role: "status" }, "渠道配置已变化，请关闭后重新选择参考图。") : null,
							React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: locked || !referenceDraft.personId || referenceDraft.gateway !== state.reference.gateway, onClick: function () { return setReference(true); } }, "确认使用")
						) : null,
						referenceBindings.map(function (binding) { return React.createElement("button", { key: binding.personId, type: "button", className: "dsh-tavern-btn", disabled: locked, onClick: function () { return setReference(false, binding.personId); } }, "取消「" + binding.name + "」的参考"); }),
						React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { setReferenceDraft(null); } }, "关闭参考设置")
					) : null,
					adjusting && state.enabled ? React.createElement("div", { className: "dsh-tavern-image-adjust", role: "region", "aria-label": "重画插图" },
						React.createElement("label", null, "重画意见（选填）", React.createElement("textarea", { value: instruction, maxLength: 2000, placeholder: "留空直接重画；例如：改成雨夜，镜头拉近", onChange: function (event) { setInstruction(event.target.value); }, disabled: locked })),
						React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: locked, onClick: function () { return generate(instruction.trim() ? "adjust" : "repaint"); } }, "开始重画"),
						React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { setAdjusting(false); } }, "取消")
					) : null,
					state.status === "running" ? React.createElement("span", { role: "status" }, sceneImageStageLabel(state)) : null,
					state.status === "running" ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || Boolean(state.cancelRequestedAt), onClick: cancelImage }, state.cancelRequestedAt ? "正在取消…" : "取消生图") : null,
					state.recovery === "save" && state.status !== "running" ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: retrySave }, "重试保存") : null,
					error || state && state.error ? React.createElement("span", { role: "alert", className: "dsh-tavern-settings-error" }, error || state.error) : null
				);
			}
			function TavernAssistantNodeView(props) {
				const data = props.node.data;
				const turnRef = props.node.location.kind === "turn" || props.node.location.kind === "step" ? props.node.location.turn : null;
				const turn = turnRef ? Number(turnRef.turn) : 0;
				const settled = data.status !== "running";
				const revision = String(data.status || "") + ":" + String(data.finalNode && data.finalNode.seq || "");
				const liveState = useLiveTavernView(props.sessionId, revision);
				const nativeMessage = tavernNativeMessageState(liveState.view, data, tavernStoryTurnForDshTurn(liveState.view, turn));
				const storyTurn = nativeMessage.turn;
                const stream = React.useRef(null);
                const [presented, setPresented] = React.useState(null);
                const streamKey = JSON.stringify([props.sessionId,turn,data.step,props.node.key]);
                React.useLayoutEffect(() => {
                    if (!settled) {
                        stream.current = data.blocks?.some(part => part.kind==='text' && part.text?.trim())
                            ? {key:streamKey,bodyId:liveState.view?.nativeBodyMessageIds?.[storyTurn]} : null;
                    } else if (stream.current && stream.current.key===streamKey) {
                        if (stream.current.finalId && stream.current.finalId!==data.finalNode?.messageId) stream.current=null;
                        else stream.current.finalId=data.finalNode?.messageId;
                    }
                },[data,settled,streamKey]);
                const pendingStream = settled && stream.current?.key===streamKey &&
                    (!stream.current.finalId || stream.current.finalId===data.finalNode?.messageId) && data.status!=='interrupted';
				const sessionTransitioning = React.useSyncExternalStore(tavernSessionTransition.subscribe, tavernSessionTransition.getSnapshot, tavernSessionTransition.getSnapshot);
					let projection = settled ? tavernProjectionForTurn(liveState.view, storyTurn) : null;
					let mvuReceipt = settled ? tavernMvuReceiptForTurn(liveState.view, storyTurn) : null;
					const latestProjectionTurn = tavernTurnViewIndex(liveState.view).latestProjectionTurn;
				const tail = props.useTurnData("turn-tail");
				const owner = React.useMemo(function () {
					if (!turnRef || turnRef.status !== "closed" || !data.finalNode || !tail || !tail.closing || tail.closing.finalNode.seq !== data.finalNode.seq) return undefined;
					return { turn: turnRef, seq: data.finalNode.seq, openFile: props.openFile };
				}, [turnRef, data.finalNode, tail, props.openFile]);
				const mentions = React.useMemo(function () { return owner === undefined ? undefined : props.fileMentions?.(owner); }, [owner, props.fileMentions]);
				if (nativeMessage.hidden || (props.node.kind === 'tavern-opening-display' && !projection)) return null;
				// The preparation dialog already owns the live opening preview. Replaying it
				// without a session context here would execute card scripts a second time.
                const bodyId = liveState.view && isPlayMode(liveState.view.mode) && liveState.view.nativeBodyMessageIds && liveState.view.nativeBodyMessageIds[storyTurn];
                const logicalId = liveState.view?.tavernHelper?.turnMessageIds?.[String(storyTurn)];
                const adopted = settled && !!bodyId && bodyId === data.finalNode?.messageId;
                // A preceding snapshot (e.g. regeneration) may still claim the old id.
                // Never give it the new stream's display events or script identity.
                const awaitingAdoption = pendingStream && !adopted && bodyId === stream.current.bodyId &&
                    (!tail?.closing || tail.closing.finalNode?.seq===data.finalNode?.seq);
                const ownsReply = adopted || !tail?.closing || tail.closing.finalNode?.seq===data.finalNode?.seq;
                if (awaitingAdoption || !ownsReply) { projection = null; mvuReceipt = null; }
                const displayedMessage = adopted && !sessionTransitioning && liveState.view?.tavernRuntimePolicy?.trustedCardMode && Number.isInteger(logicalId) && logicalId>=0
                    ? {sessionId:props.sessionId,messageId:logicalId,lifecycleRevision:Number(liveState.view.tavernHelper?.lifecycleRevision||0),bodyId,swipeId:Number(liveState.view.tavernHelper?.messages?.[logicalId]?.swipe_id||0),messageText:String(liveState.view.tavernHelper?.messages?.[logicalId]?.message||'')} : null;
				const rendered = sessionTransitioning ? [React.createElement("div", { key: "switching", className: "dsh-tavern-session-switching", role: "status" }, "正在完成游戏初始化…")] : renderTavernAssistantBlocks({
					blocks: data.blocks,
					streaming: data.status === "running",
					interrupted: data.status === "interrupted",
					projection: projection,
					foldCode:tavernCocktailFoldsCode(liveState.view), helperContext: liveState.view && liveState.view.tavernHelper,
					trustedCardMode: Boolean(liveState.view && liveState.view.tavernRuntimePolicy && liveState.view.tavernRuntimePolicy.trustedCardMode),
					eagerFrame: storyTurn > 0 && storyTurn === latestProjectionTurn,
                    htmlRecentStoryTurns: liveState.view?.recentStoryTurns || [],
                    htmlOpeningStoryTurns: liveState.view?.openingStoryTurns || [],
                    legacyHtmlAutomatic: liveState.view?.messageHtmlAutomatic === "all",
					executeSlash: props.executeSlash,
					sessionId: props.sessionId,
					turn: storyTurn,
					renderMessageImages: props.renderMessageImages,
					mentions: mentions,
					t: props.t,
                    onBodyReady: pendingStream && projection && presented!==streamKey && storyTurn===latestProjectionTurn ? ()=>setPresented(streamKey) : null,
                    displayedMessage
				});
				if (settled && bodyId && data.finalNode && !adopted && !awaitingAdoption) return null;
				if (!(data.status === "running" || data.status === "interrupted" || rendered.length > 0)) return null;
				const mvuReceiptNode = mvuReceipt ? React.createElement(TavernMvuReceipt, { receipt: mvuReceipt, sessionId: props.sessionId, turn: storyTurn, canRetry: storyTurn === liveState.view?.latestAssistantTurn }) : null;
				const sceneImagesEnabled = Boolean(liveState.view && liveState.view.releaseCapabilities && liveState.view.releaseCapabilities.sceneImages);
				const illustration = sceneImagesEnabled && settled && ownsReply && !awaitingAdoption && storyTurn > 0 && isPlayMode(liveState.view && liveState.view.mode) && !sessionTransitioning ? React.createElement(SceneIllustration, { key: props.sessionId + ":" + storyTurn, sessionId: props.sessionId, turn: storyTurn }) : null;
				return React.createElement(TavernSpCarrierSurface,{identity:adopted&&!sessionTransitioning&&Number.isInteger(logicalId)?{sessionId:props.sessionId,messageId:logicalId,lifecycleRevision:Number(liveState.view?.tavernHelper?.lifecycleRevision||0),bodyId,swipeId:Number(liveState.view?.tavernHelper?.messages?.[logicalId]?.swipe_id||0)}:null},React.createElement("div", { className: "dsh-tavern-assistant", "data-streaming": data.status === "running" || undefined }, rendered, illustration, mvuReceiptNode, adopted && !sessionTransitioning && liveState.view.replySwipes?.[storyTurn] ? React.createElement(ReplySwipeControl,{sessionId:props.sessionId,row:liveState.view.replySwipes[storyTurn]}) : null));
			}
			function TavernForkAssistantAction(props) {
				const liveState = useLiveTavernView(props.sessionId, String(props.messageId || ""));
				const [forking, setForking] = React.useState(false);
				// Match the same Chat projection that owns this action row; the
				// durable model event can have a different id after host projection.
				const latestMessageId = props.useChat(latestTavernAssistantMessageId);
				const view = liveState.view;
				const forkTurn = Number(view && view.forkTurnsByMessageId && view.forkTurnsByMessageId[String(props.messageId || "")]) || 0;
				const canFork = view && isPlayMode(view.mode) && forkTurn > 0;
				if (!canFork) return null;
				async function fork(polish) {
					if (forking) return;
					setForking(true);
					try { await tavernConversationForkRequests.request({ sessionId: props.sessionId, turn: forkTurn, polish:polish===true }); }
					catch (error) { tavernErrorHub.report("分叉对话", error); }
					finally { setForking(false); }
				}
				return React.createElement(React.Fragment,null,React.createElement(DshUi.Tooltip, { label: forking ? "正在分叉…" : "从这一轮分叉", side: "bottom" },
					React.createElement("button", { type: "button", className: "dsh-tavern-message-fork", "aria-label": "从这一轮分叉", disabled: forking, onClick: fork },
						React.createElement(DshUi.IconBranchOutlineRegular, null))),
                    forkTurn!==view.latestAssistantTurn && !view.openingStoryTurns?.includes(forkTurn) ? React.createElement("button",{type:"button",disabled:forking,onClick:()=>fork(true)},"在分支中精修") : null);
			}
            // rc.5 hides whitespace-only assistant steps before the renderer runs.
            // The greeting can still have an interactive, regex-rendered body.
            function tavernOpeningDisplayNode() {
                return {
                    kind: 'tavern-opening-display', target: 'chat',
                    match: { 'assistant/message': event => {
                        const message = event.data?.message;
                        if (event.surfaceOp !== 'append' || event.data.turn !== 1 ||
                            message?.source?.provider !== 'dsh-tavern' || message.source.model !== 'character-card' ||
                            !Array.isArray(message.content) || message.content.some(part => part.type !== 'text' || part.text.trim())) return null;
                        return {id:message.id,role:'start'};
                    } },
                    start: (_context, match) => {
                        const {seq,time,data} = match.event;
                        const blocks = data.message.content.map(part => ({kind:'text',text:part.text}));
                        const finalNode = {kind:'assistant',seq,time,turn:data.turn,step:data.step,messageId:data.message.id,blocks};
                        return {status:'settled',blocks,finalNode};
                    },
                    update: context => context.state,
                    buildViewNode: context => context.state && ({
                        key:context.key, id:context.id, kind:'tavern-opening-display', target:'chat',
                        location:context.start.location, anchorSeq:context.state.finalNode.seq,
                        visibility:'visible', groupTree:'turn', data:context.state
                    })
                };
            }
			function register(input) {
				const scriptOwner = createTavernScriptSessionOwner({ sessions: input.ctx.sessions });
				const executeSlash = createTavernFrameSlashExecutor(input.ctx);
                input.ctx.inject?.(['uiConversation'], scope => scope.uiConversation.events.register(tavernOpeningDisplayNode()));
                input.ctx.effect(function () {
                    return input.slots.inject("conversation.chat.node", () => input.slots.register({
                        name:"conversation.chat.node",key:"tavern-opening-display",
                        inject:sessionId=>({fileMentions:owner=>input.ctx.get("chatFileMentions")?.forClosing(owner,sessionId)})
                    }, props=>React.createElement(TavernWindowedNode,{...props,bodyComponent:TavernAssistantNodeView,executeSlash})));
                }, 'dsh-tavern: render presentation-only opening');
				input.ctx.effect(function () {
					scriptOwner.start();
					return function () { scriptOwner.dispose(); };
				}, "dsh-tavern: game script owner");
				input.ctx.effect(function () {
					return input.slots.inject("conversation.session.header.actions", function () { return input.slots.register({
						name: "conversation.session.header.actions", id: "dsh-tavern-script-runtime", order: -140, label: "人物卡脚本运行时"
					}, function () { return React.createElement(TavernScriptRuntime, { owner: scriptOwner }); }); });
				}, "dsh-tavern: conversation script lifecycle");
				input.ctx.effect(function () {
					return input.slots.inject("conversation.chat.node", function () { return input.slots.register({
						name: "conversation.chat.node",
						key: "assistant-step",
						priority: -1,
						inject: sessionId => ({
							fileMentions: owner => input.ctx.get("chatFileMentions")?.forClosing(owner, sessionId)
						})
					}, function (props) {
						// Hide only our model-facing seed; keep it in Session history and requests.
						if (props.node.data.finalNode && /^tavern-seed-trajectory:v1:.+:2$/.test(String(props.node.data.finalNode.messageId || ""))) return null;
						return React.createElement(TavernWindowedNode, Object.assign({}, props, { bodyComponent: TavernAssistantNodeView, executeSlash: executeSlash }));
					}); });
				}, "dsh-tavern: inline assistant renderer");
				input.ctx.effect(function () {
					return input.slots.inject("conversation.chat.node", function () { return input.slots.register({
						name: "conversation.chat.node",
						key: "user",
						priority: -1
					}, props => React.createElement(TavernWindowedNode, Object.assign({}, props, { bodyComponent: TavernUserNodeView }))); });
				}, "dsh-tavern: raw user message renderer");
				input.ctx.effect(function () {
					return input.slots.inject("conversation.chat.node", function () { return input.slots.register({
						name: "conversation.chat.node", key: "context", priority: -1
					}, TavernContextNodeView); });
				}, "dsh-tavern: context metadata renderer");
				input.ctx.effect(function () {
					return input.slots.inject("conversation.chat.assistant-actions", function () { return input.slots.register({
						name: "conversation.chat.assistant-actions", id: "dsh-tavern-fork", order: 20,
						inject: function (sessionId) { return { sessionId: sessionId }; }
					}, TavernForkAssistantAction); });
				}, "dsh-tavern: conversation fork action");
			}
			return Object.freeze({ register: register });
		}

		async function deleteTavernCards(cards, remove) {
			const results = [];
			const paths = new Set();
			for (const card of cards) {
				if (paths.has(card.path)) continue;
				paths.add(card.path);
				try {
					const result = await remove(card.path);
					if (!result || result.deleted !== true) throw new Error("人物卡未删除");
					results.push({ path: card.path, name: card.name, ok: true });
				} catch (error) { results.push({ path: card.path, name: card.name, ok: false, error: String(error && error.message || error) }); }
			}
			return results;
		}

		function isMissingSessionArchiveError(error) {
			const message = String(error && error.message || error || "").toLowerCase();
			return message.indexOf("session-not-found") >= 0 || (message.indexOf("cannot archive session") >= 0 && message.indexOf("no such session") >= 0);
		}

		// Archive the DSH session, stop Tavern work, then remove the record (local order since
		// b181bc86). A chat whose session cannot be archived is kept, never a hidden orphan.
		async function deleteTavernChats(items, archiveSession, call = rpc) {
			const failures = [], archived = [];
			if (!items.length) return { removed: [], failures };
			for (const item of items) {
				try {
					try { await archiveSession(item.sessionId); }
					catch (archiveError) { if (!isMissingSessionArchiveError(archiveError)) throw archiveError; }
					archived.push(item.chatId);
				} catch (error) { failures.push({ chatId: item.chatId, error: String(error && error.message || error) }); }
			}
			const prepared = await call("prepareDeleteChats", { chatIds: archived });
			failures.push(...prepared.results.filter(result => !result.ok));
			const ready = prepared.results.filter(result => result.ok).map(result => result.chatId);
			const deleted = await call("deleteChats", { chatIds: ready });
			failures.push(...deleted.results.filter(result => !result.ok));
			return { removed: deleted.results.filter(result => result.ok).map(result => result.chatId), failures };
		}

		function tavernCardPathKey(path) { return String(path || "").replace(/\\/g, "/"); }

		// Upstream ba65bd02: play history survives its card unless the player opts in; card
		// workbench conversations always stay.
		async function askTavernCardChatRemoval(paths, askConfirm, call = rpc) {
			const wanted = new Set(paths.map(tavernCardPathKey));
			const listed = await call("listSessions");
			const chats = (listed.sessions || []).filter(entry => entry.chatId && entry.sessionId && groupOfMode(entry.mode) === "play" && wanted.has(tavernCardPathKey(entry.cardPath)));
			if (!chats.length) return [];
			const accepted = await askConfirm((paths.length > 1 ? "这些人物卡" : "这张人物卡") + "还有 " + chats.length + " 个游玩记录，要一起删除吗？\n删除后无法恢复。", { confirmText: "一起删除", cancelText: "保留游玩记录" });
			return accepted ? chats : [];
		}

		// Only the history of cards that were actually deleted goes.
		async function removeTavernCardChats(chats, results, archiveSession, call = rpc) {
			const deletedPaths = new Set(results.filter(item => item.ok).map(item => tavernCardPathKey(item.path)));
			const items = chats.filter(entry => deletedPaths.has(tavernCardPathKey(entry.cardPath)));
			if (!items.length) return { notice: "", sessionIds: [] };
			let outcome;
			try { outcome = await deleteTavernChats(items, archiveSession, call); }
			catch (error) { return { notice: "游玩记录删除失败：" + String(error && error.message || error), sessionIds: [] }; }
			const sessionIds = items.filter(entry => outcome.removed.includes(entry.chatId)).map(entry => entry.sessionId);
			return { notice: "游玩记录删除 " + outcome.removed.length + " 个" + (outcome.failures.length ? "，" + outcome.failures.length + " 个失败，可在左侧历史中重试" : ""), sessionIds };
		}

		// The sidebar listens, so an open chat of a deleted card does not stay on screen.
		function announceTavernChatsRemoved(sessionIds) {
			if (sessionIds.length) window.dispatchEvent(new CustomEvent("dsh-tavern-chats-removed", { detail: { sessionIds } }));
		}

		// @include card-organization.js
		// @include modules/history-favorites.js
        function useCardBatchDeletion(cards, busy, setBusy, refresh, archiveSession) {
            const askConfirm = useTavernConfirm("useCardBatchDeletion");
			const [managing, setManaging] = React.useState(false);
			const [paths, setPaths] = React.useState([]);
			const [notice, setNotice] = React.useState("");
			const running = React.useRef(false);
			const selected = cards.filter(card => paths.includes(card.path));
			function toggle(path) { if (!busy && !running.current) setPaths(previous => previous.includes(path) ? previous.filter(value => value !== path) : previous.concat(path)); }
			function isSelected(path) { return paths.includes(path); }
			function reset() { setManaging(false); setPaths([]); setNotice(""); }
			async function removeSelected(targets) {
				const selection = Array.isArray(targets) ? targets : selected;
				if (busy || running.current || !selection.length) return;
				running.current = true; setBusy(true); setNotice("");
				try {
					const names = selection.slice(0, 20).map(card => "• " + card.name + "（" + card.path + "）").join("\n");
					if (!(await askConfirm("删除所选的 " + selection.length + " 张人物卡吗？\n\n" + names + (selection.length > 20 ? "\n……共 " + selection.length + " 张" : "") + "\n\n人物卡工作版和原版都会删除，已有对话默认保留（有游玩记录时会再询问是否一起删除）。此操作不可撤销。"))) return;
					let chats;
					try { chats = archiveSession ? await askTavernCardChatRemoval(selection.map(card => card.path), askConfirm) : []; }
					catch (error) { setNotice("读取游玩记录失败，未删除人物卡：" + String(error && error.message || error)); return; }
					const results = await deleteTavernCards(selection, path => rpc("deleteCard", { path }));
					const failed = results.filter(item => !item.ok);
					const chatRemoval = chats.length ? await removeTavernCardChats(chats, results, archiveSession) : { notice: "", sessionIds: [] };
					if (chatRemoval.sessionIds.length) announceTavernChatsRemoved(chatRemoval.sessionIds);
					setPaths(failed.map(item => item.path));
					setNotice("已删除 " + (results.length - failed.length) + " 张" + (failed.length ? "，" + failed.length + " 张失败，可重试：" + failed.map(item => item.name + "：" + item.error).join("；") : "。") + (chatRemoval.notice ? " " + chatRemoval.notice + "。" : ""));
					await refresh();
					notifyTavernDataChanged(["cards", "sessions"], "cards");
				} catch (error) { setNotice(previous => previous + " 刷新失败：" + String(error && error.message || error)); }
				finally { running.current = false; setBusy(false); }
			}
			function toolbar(visible) {
				const h = React.createElement;
				return h("div", { className: "dsh-tavern-card-batch" },
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setManaging(!managing); setPaths([]); setNotice(""); } }, managing ? "取消批量选择" : "批量删除"),
					managing ? h(React.Fragment, null,
						h("button", { className: "dsh-tavern-btn", disabled: busy || !visible.length, onClick: function () { setPaths(previous => Array.from(new Set(previous.concat(visible.map(card => card.path))))); } }, "全选当前列表"),
						h("button", { className: "dsh-tavern-btn", disabled: busy || !selected.length, onClick: function () { setPaths([]); } }, "清空选择"),
						h("span", { className: "dsh-tavern-card-batch-count" }, "已选 " + selected.length + " 张"),
						h("button", { className: "dsh-tavern-btn danger", disabled: busy || !selected.length, onClick: removeSelected }, busy ? "正在删除…" : "删除所选（" + selected.length + "）")) : null,
					notice ? h("div", { role: "status", className: "dsh-tavern-card-batch-notice" }, notice) : null);
			}
			function checkbox(card) {
				return managing ? React.createElement("input", {
					type: "checkbox",
					className: "dsh-tavern-card-batch-checkbox",
					checked: paths.includes(card.path),
					disabled: busy,
					"aria-label": "选择人物卡：" + card.name + "（" + card.path + "）",
					onClick: function (event) { event.stopPropagation(); },
					onChange: function () { toggle(card.path); }
				}) : null;
			}
			return { managing, toggle, toolbar, checkbox, isSelected, reset, paths, remove: removeSelected, begin:()=>{setManaging(true);setPaths([]);setNotice("");} };
		}

		function tavernHistoryCardKey(item) {
			return item.cardPath ? "card:" + item.cardPath : "unbound:" + (item.chatId || item.sessionId);
		}

		// The preview already shrinks and caps its iframes (5bb621f2/Z94), so dialog
		// scrollHeight alone cannot tell whether the opening needs more room.
		function tavernOpeningSettingsNeedCollapse(dialog, host) {
			const preview = dialog && dialog.querySelector(".dsh-tavern-greeting-preview");
			if (!preview) return false;
			const limit = parseFloat(host.getComputedStyle(dialog).maxHeight);
			if (!Number.isFinite(limit)) return false;
			let needed = dialog.scrollHeight + dialog.offsetHeight - dialog.clientHeight;
			for (const frame of preview.querySelectorAll("iframe:not([aria-hidden='true'])")) {
				const contentHeight = Number(frame.getAttribute("data-dsh-tavern-content-height"));
				if (contentHeight > 0) needed += Math.max(0, contentHeight - frame.getBoundingClientRect().height);
			}
			needed += Math.max(0, preview.scrollHeight - preview.clientHeight);
			return needed > limit + 2;
		}

		function observeTavernOpeningSettings(dialog, host, fit) {
			let queued = null, stopped = false;
			function run() { queued = null; if (!stopped) fit(); }
			function schedule() { if (!stopped && queued === null) queued = host.requestAnimationFrame(run); }
			const resize = typeof host.ResizeObserver === "function" ? new host.ResizeObserver(schedule) : null;
			if (resize) { resize.observe(dialog); const preview = dialog.querySelector(".dsh-tavern-greeting-preview"); if (preview) resize.observe(preview); }
			const mutations = typeof host.MutationObserver === "function" ? new host.MutationObserver(schedule) : null;
			if (mutations) mutations.observe(dialog, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style", "class", "data-dsh-tavern-content-height"] });
			host.addEventListener("resize", schedule); schedule();
			return function () { stopped = true; if (queued !== null) host.cancelAnimationFrame(queued); resize?.disconnect(); mutations?.disconnect(); host.removeEventListener("resize", schedule); };
		}

		function useTavernOpeningSettings(cardKey, enabled) {
			const ref = React.useRef(null);
			const [state, setState] = React.useState({ cardKey: cardKey, collapsed: false, manual: false });
			const current = state.cardKey === cardKey ? state : { collapsed: false, manual: false };
			React.useLayoutEffect(function () {
				setState(previous => previous.cardKey === cardKey ? previous : { cardKey: cardKey, collapsed: false, manual: false });
			}, [cardKey]);
			React.useEffect(function () {
				const dialog = ref.current;
				if (!enabled || !dialog) return;
				return observeTavernOpeningSettings(dialog, dialog.ownerDocument.defaultView, function () {
					if (tavernOpeningSettingsNeedCollapse(dialog, dialog.ownerDocument.defaultView)) setState(previous => previous.cardKey !== cardKey || previous.manual || previous.collapsed ? previous : { ...previous, collapsed: true });
				});
			}, [cardKey, enabled]);
			return { ref: ref, collapsed: current.collapsed, toggle: function () { setState(previous => ({ cardKey: cardKey, manual: true, collapsed: !(previous.cardKey === cardKey && previous.collapsed) })); } };
		}

		function groupTavernHistory(history, summaries = {}) {
			function timestamp(value) { const n = Number(value); return Number.isFinite(n) ? n : (Date.parse(value) || 0); }
			function activity(item) { return Math.max(timestamp(item.lastOpenedAt), timestamp(item.updatedAt), timestamp(summaries[item.sessionId]?.updatedAt)); }
			const groups = new Map();
			for (const item of history.slice().sort((a, b) => activity(b) - activity(a))) {
				const key = tavernHistoryCardKey(item);
				if (!groups.has(key)) groups.set(key, { key, name: item.cardName || "未命名人物卡", path: item.cardPath || "", items: [] });
				groups.get(key).items.push(item);
			}
			return Array.from(groups.values());
		}

        // @include modules/anchored-menu.js

        function TavernCardListContent(props) {
            const card = props.card, h = React.createElement;
            return h(React.Fragment, null,
                h('span', {className:'dsh-tavern-card-thumb', 'aria-hidden':true},
                    h('span',null,Array.from(card.name || '卡')[0]),
                    card.hasImage ? h('img',{key:card.path,src:'/api/dsh-tavern/card-image?path='+encodeURIComponent(card.path),alt:'',loading:'lazy',onError:event=>{event.currentTarget.hidden=true;}}) : null),
                h('span',{className:'dsh-tavern-card-list-copy'},
                    h('b',null,card.name),
                    card.tags?.length ? h('span',{className:'dsh-gallery-tags',title:card.tags.join('、')},card.tags.slice(0,3).join(' · ')+(card.tags.length>3?' +'+(card.tags.length-3):'')) : null,
                    props.showFile ? h('span',{className:'dsh-tavern-card-filename'},'文件：'+String(card.path || '').replace(/\\/g,'/').split('/').pop()) : null,
                    h('span',{className:card.readError ? 'dsh-tavern-dock-error' : undefined},card.readError || props.detail),
                    props.extra ? h('span',null,props.extra) : null));
        }

		function createTavernShellFeatureModule() {
		// @include modules/game-package-ui.js

		function TavernSidebar(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
            function cardDetails(card, actions) {
                return h('details',{className:'dsh-tavern-card-details'},
                    h('summary',{'aria-label':'更多 · '+card.name},'更多'),
                    h('div',{className:'dsh-tavern-card-detail-body'},
                        h('span',null,'文件：'+String(card.path || '').replace(/\\/g,'/').split('/').pop()),
                        actions ? organization.groupControls(card) : null,
                        actions ? h('div',{className:'dsh-tavern-card-detail-actions'},
                            h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>exportCard(card)},'导出'),
                            h('button',{className:'dsh-tavern-btn danger',disabled:busy,onClick:()=>cardBatch.remove([card])},'从人物卡库删除')) : null));
            }

			const collapsed = props.collapsed;
			const current = props.useSessions(function (state) { return props.navigation.currentId(state); });
			const summaries = props.useSessions(function (state) { return state.byId; });
			const workspaceId = props.useWorkspaces(function (state) { return props.conversationHost.workspaceId(state, current); });
			const [cards, setCards] = React.useState([]);
            const duplicateCardNames = React.useMemo(() => {
                const counts = new Map();
                for (const card of cards) counts.set(card.name, (counts.get(card.name) || 0) + 1);
                return new Set([...counts].filter(([,count]) => count > 1).map(([name]) => name));
            }, [cards]);
			const [initialResources, setInitialResources] = React.useState([]);
			const [selectedInitialResources, setSelectedInitialResources] = React.useState({});
			const [history, setHistory] = React.useState([]);
			const [historyGroupState, setHistoryGroupState] = React.useState(function () {
				try { const value = JSON.parse(window.localStorage.getItem("dsh-tavern-history-groups") || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch (_) { return {}; }
			});
			const activeHistoryItem = history.find(item => item.sessionId === current && isPlayMode(item.mode));
			const activeHistoryGroup = activeHistoryItem ? tavernHistoryCardKey(activeHistoryItem) : "";
			React.useEffect(function () {
				if (activeHistoryGroup) setHistoryGroupState(previous => ({ ...previous, [activeHistoryGroup]: true }));
			}, [current, activeHistoryGroup]);
			React.useEffect(function () {
				try { window.localStorage.setItem("dsh-tavern-history-groups", JSON.stringify(historyGroupState)); } catch (_) {}
			}, [historyGroupState]);
			const [picking, setPicking] = React.useState(false);
            const pickerOpener = React.useRef(null);
            const homeImport = React.useRef(null);
            const [homeTarget, setHomeTarget] = React.useState(null);
            React.useEffect(function () {
                const sync = () => setHomeTarget(document.querySelector('.dsh-tavern-landing > .dsh-tavern-home-mount'));
                document.addEventListener('dsh-tavern-landing-changed', sync); sync();
                return () => document.removeEventListener('dsh-tavern-landing-changed', sync);
            }, []);
			const [busy, setBusy] = React.useState(false);
            const historyOpening = React.useRef(null);
            const [openingHistoryId, setOpeningHistoryId] = React.useState('');
			const cardCreation = React.useRef(false), currentSession = React.useRef(current);
			currentSession.current = current;
			const cardBatch = useCardBatchDeletion(cards, busy, setBusy, refresh, props.archiveSession);
			const [error, setError] = usePersistentError("左侧栏操作");
            const historyPrefs = useTavernHistoryFavorites(setError);
			const [importFeedback, setImportFeedback] = React.useState(null);
            const organization = useCardOrganization(cards,busy,refresh,setError,cardBatch,'picker');
			const [uiMode, setUiMode] = React.useState("play");
			const [requestMode, setRequestMode] = React.useState("dsh");
			const compatibilityAvailable = true;
			const [trustedCardMode, setTrustedCardMode] = React.useState(false);
			const [cardEntry, setCardEntry] = React.useState("");
			const [openingPicker, setOpeningPicker] = React.useState(null);
            React.useEffect(function () {
                const id = openingPicker && openingPicker.preparationId;
                if (!id) return;
                return function () { rpc("releaseOpeningPreparation", { id: id }).catch(function (error) { tavernErrorHub.report("释放开局准备", error); }); };
            }, [openingPicker && openingPicker.preparationId]);
			const [chatImport, setChatImport] = React.useState(null);
			const openingSettings = useTavernOpeningSettings(openingPicker && openingPicker.card.path, picking && Boolean(openingPicker) && !chatImport && !busy);
			const chatImportFile = React.useRef(null);
			const [pendingOpen, setPendingOpen] = React.useState(null);
			const [menuSession, setMenuSession] = React.useState(null);
            const historyMenu = React.useRef(null);
            React.useLayoutEffect(() => {
                const menu = historyMenu.current;
                if (menuSession && menu) return attachTavernMenu(menu.previousElementSibling,menu,()=>setMenuSession(null));
            },[menuSession,history,historyPrefs.only]);
			const [managing, setManaging] = React.useState(false);
			const [selectedChats, setSelectedChats] = React.useState([]);
			const [deleteNotice, setDeleteNotice] = React.useState("");
			React.useEffect(function () { setSelectedChats([]); setManaging(false); setDeleteNotice(""); }, [uiMode, requestMode]);
			// Deleting a card's play history elsewhere (card library) may remove the chat open here.
			const removedChatsHandler = React.useRef(null);
			React.useEffect(function () {
				function onRemoved(event) { if (removedChatsHandler.current) removedChatsHandler.current(event.detail && event.detail.sessionIds || []); }
				window.addEventListener("dsh-tavern-chats-removed", onRemoved);
				return function () { window.removeEventListener("dsh-tavern-chats-removed", onRemoved); };
			}, []);
			function toggleChatSelection(chatId) {
				if (busy) return;
				setSelectedChats(function (ids) { return ids.includes(chatId) ? ids.filter(function (id) { return id !== chatId; }) : ids.concat(chatId); });
			}
			async function deleteSelectedConversations() {
				const items = visibleHistory.filter(function (item) { return selectedChats.includes(item.chatId); });
				if (busy || !items.length || !(await askConfirm("删除这 " + items.length + " 个对话？\n删除后无法恢复，人物卡和世界书会保留。"))) return;
				setBusy(true); setError(""); setDeleteNotice("");
				try {
					const outcome = await deleteTavernChats(items, props.archiveSession, call);
					const failures = outcome.failures;
					const removed = outcome.removed;
					setSelectedChats(failures.map(function (result) { return result.chatId; }));
					setDeleteNotice("已删除 " + removed.length + " 个" + (failures.length ? "，" + failures.length + " 个失败，可重试" : ""));
					if (failures.length) setError(failures.map(function (result) { const item = items.find(function (item) { return item.chatId === result.chatId; }); return (item && (item.title || item.cardName) || result.chatId) + "：" + result.error; }).join("\n"));
					if (items.some(function (item) { return item.sessionId === current && removed.includes(item.chatId); })) {
						props.navigation.clear();
						const next = visibleHistory.find(function (item) { return !removed.includes(item.chatId); });
						if (next) await openSessionWhenReady(next.sessionId);
						else openPicker("cards");
					}
					await refresh();
				} catch (error) { setError(String(error.message || error)); await refresh(); }
				finally { setBusy(false); }
			}
			const [updateStatus, setUpdateStatus] = React.useState({ phase: "loading", host: "cli" });
			const updateOperationRef = React.useRef(false);
			const updateStartedAtRef = React.useRef(0);
			const updateRecoveryRef = React.useRef({ sawOffline: false, reloading: false });
			const lastModeSession = React.useRef(null);
			const fileRef = React.useRef(null);
			const initialImportRef = React.useRef(null);
			const playWorkspaceIdRef = React.useRef(workspaceId);
			const playWorkspaceResolverRef = React.useRef(null);
			const playPrewarmRef = React.useRef(null);
			const sessionListRecoveryRef = React.useRef(null);
			playWorkspaceIdRef.current = workspaceId;
			if (playWorkspaceResolverRef.current === null) {
				playWorkspaceResolverRef.current = createPlayWorkspaceResolver({
					currentWorkspaceId: function () { return playWorkspaceIdRef.current; },
					resourceRoot: function () { return call("getResourceWorkspace"); },
					createWorkspace: function (input) { return props.workspaces.create(input); }
				});
			}
			if (playPrewarmRef.current === null) {
				playPrewarmRef.current = createConversationPrewarmModule({
					sessionIds: function () { return Object.keys(props.sessions.list.getSnapshot().byId || {}); },
					resolveWorkspace: playWorkspaceResolverRef.current,
					connectWorkspace: function (targetWorkspaceId) { return props.conversationHost.connectWorkspace(targetWorkspaceId); },
                    prepareSession: (id, options) => props.navigation.acquire(id, options),
					archiveSession: async function (sessionId) {
						try { await props.navigation.archive(sessionId); }
						catch (error) { if (!isMissingSessionArchiveError(error)) throw error; }
					},
					report: function (timing) {
						if (timing.phase === "ready") console.info("dsh-tavern: 游戏 Session 预热完成", timing.elapsedMs + "ms", timing.created ? "新建" : "复用");
						else if (timing.phase === "failed") console.warn("dsh-tavern: 游戏 Session 预热失败，将在开始时重试", timing.error);
						else if (timing.phase === "cleanup-failed") console.warn("dsh-tavern: 未使用的预热 Session 清理失败", timing.error);
					}
				});
			}
			if (sessionListRecoveryRef.current === null) {
				sessionListRecoveryRef.current = createSessionListRecoveryModule({
					summary: function (sessionId) { return props.sessions.list.getSnapshot().byId[sessionId]; },
					binding: function (sessionId) { return props.sessions.binding(sessionId); },
					refresh: function () { return typeof props.sessions.refresh === "function" ? props.sessions.refresh() : Promise.resolve(); },
					addressable: function (sessionId) { return Boolean(props.sessions.list.getSnapshot().byId[sessionId] && (typeof props.sessions.retain === "function" || props.sessions.binding(sessionId))); },
					open: function (sessionId) { return props.navigation.open(sessionId); },
					isUnknownSession: isUnknownSessionSelectError
				});
			}
			const currentSummary = current ? summaries[current] : null;
			const readyTavernSession = current && summaries[current] && summaries[current].blank === false && history.some(function (entry) { return entry.sessionId === current && isPlayMode(entry.mode); }) ? current : "";
			const readyCardSession = current && summaries[current] && summaries[current].blank === false && history.some(function (entry) { return entry.sessionId === current && entry.mode === "card"; }) ? current : "";
			React.useEffect(function () {
				if (!current || !summaries[current] || !props.sessions.binding(current)) return;
				const latest = tavernErrorHub.getSnapshot()[0];
				if (!latest || latest.source !== "左侧栏操作") return;
				if (latest.message === "对话列表同步超时，请刷新页面后重试：" + current) setError("");
			}, [current, summaries]);
			function call(method, args) { return rpc(method, args); }
			function isMissingUpdateApiError(error) {
				return String(error && error.message || error || "").indexOf("未知方法: getUpdateStatus") >= 0;
			}
			function notifyDataChanged(kinds) {
				notifyTavernDataChanged(kinds, "sidebar");
			}
			const cardListRevision=React.useRef(0);
			function refreshSidebarCards(){
				const revision=++cardListRevision.current;
				return call("listCards").then(result=>{
					if(revision===cardListRevision.current){setCards(result.cards||[]);tavernErrorHub.resolve("左侧栏人物卡")}
				},error=>{if(revision===cardListRevision.current)tavernErrorHub.report("左侧栏人物卡",error)});
			}
			function refresh() {
				// Retirement annotations refresh independently. Their coalesced repeat
				// chain may remain active while native session metadata changes; it must
				// not keep navigation/new-game controls busy after required lists arrive.
				void Promise.resolve().then(function () { return tavernRetirementNotices.refresh(); }).catch(function (err) { tavernErrorHub.report("后台会话标注", err); });
				return Promise.all([
					refreshSidebarCards(),
					call("listSessions").then(function (result) {
						const sessions = result.sessions || [];
						setHistory(sessions); setTrustedCardMode(result.capabilities?.trustedCardMode === true); publishSessionModes(sessions);
						if (!sessions.some(function (entry) { return entry.sessionId === currentSession.current && isPlayMode(entry.mode); })) {
							setRequestMode(window.localStorage.getItem("dsh-tavern-request-mode") === "sillytavern" ? "sillytavern" : "dsh");
						}
						tavernErrorHub.resolve("左侧栏历史");
					}, function (err) { tavernErrorHub.report("左侧栏历史", err); })
				]);
			}
			React.useEffect(function () {
				function refreshSettings() { void refresh(); }
				window.addEventListener("dsh-tavern-settings-changed", refreshSettings);
				return function () { window.removeEventListener("dsh-tavern-settings-changed", refreshSettings); };
			}, [props.sessionId]);
			React.useEffect(function () {
				refresh();
				function onData(event) { if (tavernDataChangeAffects(event, ["cards", "sessions"], "sidebar")) refresh(); }
				const warmed=event=>{cardListRevision.current++;setCards(event.detail);tavernErrorHub.resolve("左侧栏人物卡")};
				window.addEventListener("dsh-tavern-warmed-cards",warmed);
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onData);window.removeEventListener("dsh-tavern-warmed-cards",warmed); };
			}, []);
			React.useEffect(function () {
				if (!current) return;
				return tavernCoordination.subscribe(current, function () {});
			}, [current]);
			React.useEffect(function () {
				return function () { playPrewarmRef.current.cancel(); };
			}, []);
			const pollingUpdate = ["loading", "checking", "starting", "running"].includes(updateStatus.phase);
			React.useEffect(function () {
				let stopped = false;
				let received = updateStatus.phase !== "loading";
				let pending = false;
				let failures = 0;
				async function refreshUpdateStatus() {
					if (stopped || pending) return;
					pending = true;
					try {
						const result = await call("getUpdateStatus");
						if (!stopped && !updateOperationRef.current && result && result.status) {
							received = true;
							failures = 0;
							tavernErrorHub.resolve("更新状态");
							const status = result.status;
							const completedInThisPage = status.phase === "completed" && updateStartedAtRef.current > 0 && Number(status.completedAt || 0) >= updateStartedAtRef.current;
							setUpdateStatus(status.phase === "completed" && !completedInThisPage ? { ...status, phase: "idle", host: status.host || "cli" } : status);
						}
					} catch (err) {
							if (stopped) return;
							failures += 1;
							// Only this read-only poll gets a startup grace period. Never replay startUpdate.
							if ((err && err.retryable || err instanceof TypeError) && failures < 3) return;
							if (isMissingUpdateApiError(err)) {
								if (!received) setUpdateStatus({ phase: "restart-required", host: "desktop" });
							} else {
								if (!received) setUpdateStatus({ phase: "failed", host: "cli", error: String(err && err.message || err) });
								tavernErrorHub.report("更新状态", err);
							}
						} finally { pending = false; }
				}
				if (pollingUpdate) refreshUpdateStatus();
				const timer = pollingUpdate ? window.setInterval(refreshUpdateStatus, 2500) : null;
				function onVisible() { if (document.visibilityState === "visible") refreshUpdateStatus(); }
				window.addEventListener("focus", refreshUpdateStatus);
				document.addEventListener("visibilitychange", onVisible);
				return function () { stopped = true; if (timer !== null) window.clearInterval(timer); window.removeEventListener("focus", refreshUpdateStatus); document.removeEventListener("visibilitychange", onVisible); };
			}, [pollingUpdate]);
			React.useEffect(function () {
				if (updateStatus.phase !== "running" || updateStatus.host === "desktop") return;
				let stopped = false;
				const recovery = updateRecoveryRef.current;
				async function probeRestartedService() {
					if (stopped || recovery.reloading) return;
					try {
						const response = await window.fetch(window.location.origin + "/?tavern-update-probe=" + Date.now(), { cache: "no-store" });
						if (!stopped && response.ok && recovery.sawOffline && !recovery.reloading) {
							recovery.reloading = true;
							reloadTavernClient();
						}
					} catch (error) {
						if (!stopped) recovery.sawOffline = true;
					}
				}
				probeRestartedService();
				const timer = window.setInterval(probeRestartedService, 400);
				return function () { stopped = true; window.clearInterval(timer); };
			}, [updateStatus.phase, updateStatus.host]);
			React.useEffect(function () {
				if (!currentSummary || currentSummary.blank) return;
				notifyDataChanged(["sessions"]);
			}, [current, currentSummary]);
			React.useEffect(function () {
				if (!current || lastModeSession.current === current) return;
				const item = history.filter(function (entry) { return entry.sessionId === current; })[0];
				if (!item) return;
				lastModeSession.current = current;
				setUiMode(groupOfMode(item.mode));
				if (isPlayMode(item.mode)) setRequestMode(compatibilityAvailable && item.requestMode === "sillytavern" ? "sillytavern" : "dsh");
			}, [current, history, compatibilityAvailable]);
			React.useEffect(function () {
				if (!openingPicker || !openingPicker.card || openingPicker.preparing || openingPicker.retrySessionId) return;
				let stopped = false;
				const cardPath = openingPicker.card.path;
				const userName = String(openingPicker.userName || "你").trim() || "你";
				const preparedKey = JSON.stringify([userName, compatibilityAvailable && requestMode === "sillytavern" ? "sillytavern" : "dsh"]);
				if (openingPicker.preparedKey === preparedKey) return;
				const timer = window.setTimeout(async function () {
					try {
						const response = await call("getCardOpenings", { path: cardPath, userName: userName, requestMode: compatibilityAvailable && requestMode === "sillytavern" ? "sillytavern" : "dsh", openingDataVersion: 2 });
						if (stopped) return;
						setOpeningPicker(function (current) {
							if (!current || current.card.path !== cardPath || (String(current.userName || "你").trim() || "你") !== userName) return current;
							const openings = openingResponseChoices(response);
							const selected = current.openings && current.openings[current.index];
							const selectedIndex = selected ? openings.findIndex(function (item) { return item.id === selected.id; }) : -1;
							return Object.assign({}, current, { preparedKey: preparedKey, preparationId: response.preparationId || "", openings: openings, index: selectedIndex >= 0 ? selectedIndex : 0, trustedCardMode: response.trustedCardMode });
						});
					} catch (err) { if (!stopped) setError(String(err && err.message || err)); }
				}, 250);
				return function () { stopped = true; window.clearTimeout(timer); };
			}, [openingPicker && openingPicker.card && openingPicker.card.path, openingPicker && openingPicker.userName, openingPicker && openingPicker.preparing, requestMode, compatibilityAvailable]);
			React.useEffect(function () {
				if (!readyTavernSession || typeof props.openStatusTab !== "function") return;
				props.openStatusTab(readyTavernSession);
			}, [readyTavernSession]);
			React.useEffect(function () {
				if (!readyCardSession) return;
				if (typeof props.openCardLibraryTab === "function") props.openCardLibraryTab(readyCardSession);
				if (typeof props.openPresetLibraryTab === "function") props.openPresetLibraryTab(readyCardSession);
				if (typeof props.openWorldBookLibraryTab === "function") props.openWorldBookLibraryTab(readyCardSession);
				if (typeof props.openResourcesTab === "function") props.openResourcesTab(readyCardSession);
			}, [readyCardSession]);
			React.useEffect(function () {
				if (current && history.some(entry => entry.sessionId === current && entry.mode === "card") && props.cleanWorkspaceDraft) return props.cleanWorkspaceDraft(current);
			}, [current, history]);
			function openPicker() {
                pickerOpener.current = document.activeElement;
				playPrewarmRef.current.cancel();
				setMenuSession(null);
				setCardEntry("");
				setOpeningPicker(null);
				setError("");
				setPicking(true);
				// Agent and filesystem imports do not emit this page's local events.
				void refreshSidebarCards();
				void call("preparePlayStart").catch(function (error) { console.warn("dsh-tavern: 游戏启动资源预热失败，将在开始时读取", error); });
			}
			async function allowPickerExit() {
                if (busy) return false;
                const changedName = openingPicker && openingPicker.initialUserName !== undefined && openingPicker.userName !== openingPicker.initialUserName;
                return !(changedName || chatImport) || await askConfirm('放弃本次准备中的修改并返回？已保存的资源和对话不受影响。', {confirmText:'放弃修改',cancelText:'继续准备'});
            }
            async function backToCards() {
                if (!(await allowPickerExit())) return;
                playPrewarmRef.current.cancel(); setChatImport(null); setOpeningPicker(null);
            }
            async function closePicker() {
                if (!(await allowPickerExit())) return;
				cardBatch.reset();
				setChatImport(null);
				playPrewarmRef.current.cancel();
				setPicking(false);
				setCardEntry("");
				setOpeningPicker(null);
			}
			async function loadInitialResources(task) {
				let resources = [];
					if (task === "worldbook") {
						const response = await call("listWorldBooks");
						resources = (response.standalone || []).concat(response.embedded || []).map(function (item) {
							return { kind: "worldbook", path: item.kind === "card" ? item.cardPath : item.path, title: item.name, detail: item.kind === "card" ? "人物卡内置 · " + item.cardName : "独立世界书" };
						});
					} else if (task === "preset") {
						const response = await call("listPresets");
						resources = (response.presets || []).map(function (item) { return { kind: "preset", path: item.path, title: item.title, detail: "作为编辑目标引用，不会在当前 Agent 中运行" }; });
					} else {
						const response = await call("listResources");
						resources = (response.resources || []).map(function (item) { return Object.assign({}, item, { kind: "source" }); });
					}
				return resources;
			}
			async function openResourcePicker(task) {
				setBusy(true); setError("");
				try {
					setInitialResources(await loadInitialResources(task));
					setSelectedInitialResources({});
					setCardEntry(task);
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function importInitialResource(file, task) {
				if (!file || !task) return;
				setBusy(true); setError("");
				try {
					const payload = await parseTextResourceFile(file);
					setImportFeedback(null);
					if (task === "worldbook") await call("importWorldBook", { payload: payload });
					else if (task === "preset") { const choice=await askConfirm('导入「'+file.name+'」',{resourceImport:true});if(!choice)return;setImportFeedback(await call("importPreset", { payload: payload,...choice })); }
					else await call("importSource", { payload: payload });
					notifyDataChanged([task === "worldbook" ? "worldbooks" : (task === "preset" ? "presets" : "scripts")]);
					setInitialResources(await loadInitialResources(task));
					setSelectedInitialResources({});
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			function toggleInitialResource(item) {
				const key = item.kind + ":" + item.path;
				setSelectedInitialResources(function (current) {
					const next = cardEntry === "script" || cardEntry === "worldbook" || cardEntry === "preset" ? {} : Object.assign({}, current);
					if (next[key]) delete next[key];
					else next[key] = { kind: item.kind, path: item.path, title: item.title };
					return next;
				});
			}
			async function ensureTavernPreset(sessionId, request) {
				await props.conversationHost.ensurePreset(sessionId, request);
			}
			async function archiveCurrentBlankSession(protectedSessionId) {
				const currentSummary = current ? summaries[current] : null;
				if (!current || !currentSummary || !currentSummary.blank) return;
				if (current === protectedSessionId) return;
				// DSH's blank flag does not mean an existing Tavern opening can be discarded.
				if (history.some(function (entry) { return entry.sessionId === current; })) return;
				try { await props.navigation.archive(current); }
				catch (archiveError) { if (!isMissingSessionArchiveError(archiveError)) throw archiveError; }
			}
			async function waitForSessionSummary(sessionId) {
				await sessionListRecoveryRef.current.wait(sessionId);
			}
			function isUnknownSessionSelectError(error) {
				return /sessions\.(?:select|retain): unknown session/i.test(String(error && error.message || error || ""));
			}
			async function openSessionWhenReady(sessionId) {
				await sessionListRecoveryRef.current.open(sessionId);
				await call("markConversationOpened", { sessionId: sessionId });
				await refresh();
				setError("");
			}
            React.useEffect(function () {
                function navigate(event) {
                    const detail = event.detail || {};
                    if (!detail.sessionId) return;
                    const acknowledge = (status, error) => window.dispatchEvent(new CustomEvent('dsh-tavern-helper-navigation-result', {
                        detail: { sessionId: detail.sessionId, requestId: detail.requestId, status, ...(error ? { error } : {}) }
                    }));
                    void openSessionWhenReady(detail.sessionId).then(() => {
                        setUiMode(groupOfMode(detail.mode || 'story'));
                        publishSessionMode(detail.sessionId, detail.mode || 'story');
                        acknowledge('opened');
                    }).catch(error => {
                        const message = String(error.message || error);
                        setError(message); acknowledge('failed', message);
                    });
                }
                window.addEventListener('dsh-tavern-helper-navigate', navigate);
                return () => window.removeEventListener('dsh-tavern-helper-navigate', navigate);
            }, []);
			async function finishPendingOpen(pending) {
				await openSessionWhenReady(pending.sessionId);
				setPendingOpen(null);
				setUiMode(groupOfMode(pending.targetMode));
				publishSessionMode(pending.sessionId, pending.targetMode);
				window.dispatchEvent(new CustomEvent("dsh-tavern-session-changed", { detail: { sessionId: pending.sessionId } }));
				if (pending.targetMode === "card") {
					if (pending.debugSource) await call("attachPlayChatDebug", { targetSessionId: pending.sessionId, sourceSessionId: pending.debugSource.sourceSessionId, turn: pending.debugSource.turn });
					if (typeof props.openCardLibraryTab === "function") props.openCardLibraryTab(pending.sessionId);
					if (typeof props.openPresetLibraryTab === "function") props.openPresetLibraryTab(pending.sessionId);
					if (typeof props.openWorldBookLibraryTab === "function") props.openWorldBookLibraryTab(pending.sessionId);
					if (typeof props.openResourcesTab === "function") props.openResourcesTab(pending.sessionId);
					if (pending.task) await props.injectTaskPrompt(pending.sessionId, pending.task, pending.label, pending.card, (pending.selectedResources || []).length > 0, pending.taskSupplement);
					(pending.selectedResources || []).forEach(function (resource) { props.appendMention(pending.sessionId, resource.kind, resource.path, resource.title); });
				} else if (typeof props.openStatusTab === "function") props.openStatusTab(pending.sessionId);
				// The opening submission still owns its live draft until the first
				// send succeeds. Retain its realm, form and initialized script state.
				if (!pending.retainOpeningPreview) { setOpeningPicker(null); setPicking(false); setCardEntry(""); }
			}
			const conversationLifecycle = createConversationLifecycleModule({
				archiveCurrent: archiveCurrentBlankSession,
				resolveWorkspace: async function (request) {
					if (request.kind !== "card") return playWorkspaceResolverRef.current();
					const resourceRoot = await call("getResourceWorkspace");
					const resourceWorkspace = await props.workspaces.create({ path: resourceRoot.path });
					return resourceWorkspace.workspaceId;
				},
				connectWorkspace: function (targetWorkspaceId) { return props.conversationHost.connectWorkspace(targetWorkspaceId); },
				waitForSession: waitForSessionSummary,
                usingSession: (id, operation) => props.navigation.using(id, operation),
				ensurePreset: ensureTavernPreset,
				createChat: function (request, sessionId) {
					return call("startChat", {
						path: request.card && request.card.path ? request.card.path : "",
						sessionId: sessionId,
						mode: request.targetMode,
						cardTask: request.task || "",
						openingId: request.openingId || "",
						preparationId: request.preparationId || "",
						userName: request.userName || "你",
						requestMode: compatibilityAvailable && request.requestMode === "sillytavern" ? "sillytavern" : "dsh"
					});
				},
				rememberPending: setPendingOpen,
				finishOpen: finishPendingOpen
			});
			React.useEffect(function () {
				function onStartSessionOpening(event) {
					const detail = event.detail;
					if (!detail || detail.handled || detail.sourceSessionId !== current) return;
					detail.handled = true;
					if (busy) { detail.reject(new Error("正在处理其他操作，请稍后重试")); return; }
					setBusy(true); setError("");
					conversationLifecycle.start(Object.assign({ kind: "play" }, detail.request)).then(detail.resolve, function (error) {
						setError("开始旅程失败：" + String(error.message || error)); detail.reject(error);
					}).finally(function () { setBusy(false); });
				}
				window.addEventListener("dsh-tavern-start-session-opening", onStartSessionOpening);
				return function () { window.removeEventListener("dsh-tavern-start-session-opening", onStartSessionOpening); };
			}, [current, busy, conversationLifecycle]);
			async function retryPendingOpen() {
				if (!pendingOpen) return;
				setBusy(true); setError("");
				try { await finishPendingOpen(pendingOpen); }
				catch (err) { setError("重新连接 Session 失败：" + String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function previewChatImport(file) {
				if (!file || !openingPicker) return;
				setBusy(true); setError("");
				try {
					if (file.size > 8 * 1024 * 1024) throw new Error("聊天文件最大支持 8 MB");
					const text = await file.text();
					const preview = await call("previewChatImport", { cardPath: openingPicker.card.path, text: text });
					setChatImport({ cardPath: openingPicker.card.path, text: text, fileName: file.name, preview: preview, userName: preview.userName, textOnly: false });
				} catch (error) { setError(String(error.message || error)); }
				finally { setBusy(false); }
			}
			async function importConversation() {
				if (busy || !chatImport || !openingPicker || chatImport.cardPath !== openingPicker.card.path) return;
				setBusy(true); setError("");
				const key = "dsh-tavern:chat-import:" + JSON.stringify([chatImport.preview.digest, chatImport.cardPath, chatImport.userName, chatImport.textOnly]);
				try {
					await playPrewarmRef.current.cancel();
					let attempt;
					try { attempt = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
					if (!attempt) {
						const targetWorkspaceId = await playWorkspaceResolverRef.current();
						attempt = { operationId: crypto.randomUUID(), sessionId: await props.conversationHost.connectWorkspace(targetWorkspaceId) };
						localStorage.setItem(key, JSON.stringify(attempt));
					}
					await waitForSessionSummary(attempt.sessionId);
                    await props.navigation.using(attempt.sessionId, async function () {
					await ensureTavernPreset(attempt.sessionId, { kind: "play" });
					const imported = await call("importChatHistory", Object.assign({}, attempt, { cardPath: chatImport.cardPath, text: chatImport.text, fileName: chatImport.fileName, userName: chatImport.userName, textOnly: chatImport.textOnly }));
					const pending = { sessionId: attempt.sessionId, targetMode: imported.mode || "story" };
					setPendingOpen(pending);
					localStorage.removeItem(key);
					await finishPendingOpen(pending);
                    });
					setChatImport(null);
				} catch (error) { setError("导入失败：" + String(error.message || error)); }
				finally { setBusy(false); }
			}
			function newConversation(card, requestedMode, openingId, userName, initialMessage, openingCommand) {
                const targetMode = requestedMode || (uiMode === "play" ? playModeOfCard(card) : "card");
                const previousOpeningPicker = openingPicker;
                const resolvedUserName = String(userName || "你").trim() || "你";
                const transitionOpening = previousOpeningPicker && previousOpeningPicker.openings ? previousOpeningPicker.openings.find(function (item) { return item.id === openingId; }) : null;
                // Keep submission ownership on the picker across all entry points;
                // its existing preview stays mounted through send and footer retry.
                let submit;
                if (previousOpeningPicker) {
                    previousOpeningPicker.submissions ||= new Map();
                    const key = String(openingId || "");
                    if (!previousOpeningPicker.submissions.has(key)) previousOpeningPicker.submissions.set(key, createOpeningSubmission());
                    submit = previousOpeningPicker.submissions.get(key);
                } else submit = createOpeningSubmission();
                return submit({
                    begin: function () {
                        tavernSessionTransition.begin({ projection: transitionOpening && transitionOpening.projection, trustedCardMode: previousOpeningPicker && previousOpeningPicker.trustedCardMode === true });
                        setBusy(true); setError("");
                    },
                    prepare: async function () {
                        if (openingCommand) return (await openingCommand.prepare()).startCommand;
                        return initialMessage ? { input: initialMessage, triggerOnly: false } : null;
                    },
                    create: async function () {
                        let preparedSessionId = "", preparedLease;
                        try { preparedLease = await playPrewarmRef.current.claim(card && card.path, true); preparedSessionId = preparedLease && preparedLease.sessionId || ""; }
                        catch (prewarmError) { console.warn("dsh-tavern: 预热 Session 不可用，改为正常创建", prewarmError); }
                        try { return await conversationLifecycle.start({ kind: "play", targetMode: targetMode, card: card, preparationId: previousOpeningPicker && previousOpeningPicker.preparationId || "", openingId: openingId || "", userName: resolvedUserName, requestMode: compatibilityAvailable && requestMode === "sillytavern" ? "sillytavern" : "dsh", preparedSessionId: preparedSessionId, pending: { retainOpeningPreview: Boolean(previousOpeningPicker) } }); }
                        finally { preparedLease && preparedLease.release && preparedLease.release(); }
                    },
                    send: async function (created, command) {
                        if (command) await props.executeSlash(command.triggerOnly ? "/trigger" : "/send " + substituteTavernIdentityMacros(command.input, { playerName: resolvedUserName, characterName: card && card.name }) + "|/trigger", created.sessionId, { verifyResult: true });
                        if (targetMode !== "card") window.localStorage.setItem("dsh-tavern-player-name", resolvedUserName);
                        if (previousOpeningPicker) { setOpeningPicker(null); setPicking(false); setCardEntry(""); }
                    },
                    failed: function (err, created) {
                        if (previousOpeningPicker) {
                            if (created) previousOpeningPicker.retrySessionId = created.sessionId;
                            setOpeningPicker(previousOpeningPicker);
                            if (created) setPicking(true);
                        }
                        setError((created ? "游戏已创建，开局消息发送失败，可重试续接：" : String(err && err.phase || "创建对话") + "失败：") + String(err && err.message || err));
                    },
                    finish: function () { tavernSessionTransition.end(); setBusy(false); }
                });
            }
			async function preparePlayConversation(card) {
				setBusy(true); setError("");
				playPrewarmRef.current.begin({ key: card.path, kind: "play" });
				try {
					const userName = String(window.localStorage.getItem("dsh-tavern-player-name") || "你").trim() || "你";
					const preparedKey = JSON.stringify([userName, compatibilityAvailable && requestMode === "sillytavern" ? "sillytavern" : "dsh"]);
					setOpeningPicker({ card: card, openings: [], index: 0, userName: userName, initialUserName: userName, preparing: true });
					const response = await call("getCardOpenings", { path: card.path, userName: userName, requestMode: compatibilityAvailable && requestMode === "sillytavern" ? "sillytavern" : "dsh", openingDataVersion: 2 });
					const openings = openingResponseChoices(response);
					setOpeningPicker({ card: card, preparing: false, preparedKey: preparedKey, preparationId: response.preparationId || "", openings: openings, index: 0, userName: userName, initialUserName: userName, trustedCardMode: response.trustedCardMode });
				} catch (err) { setOpeningPicker(null); playPrewarmRef.current.cancel(); setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function importCard(file) {
				setBusy(true); setError("");
				try { const choice=await askConfirm('导入「'+file.name+'」',{resourceImport:true});if(!choice)return;const payload = await parseCardFile(file); setImportFeedback(await call("importCard", { payload: payload,...choice })); await refresh(); notifyDataChanged(["cards"]); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function newCardConversation(card, task, label, selectedResources, debugSource, taskSupplement) {
				if (busy || cardCreation.current) return;
				cardCreation.current = true;
				setBusy(true); setError("");
				try {
					await conversationLifecycle.start({
						kind: "card", targetMode: "card", card: card, task: task,
						pending: { task: task, label: label, card: card, selectedResources: selectedResources || [], debugSource: debugSource || null, taskSupplement: taskSupplement || "" }
					});
				} catch (err) { setError(String(err && err.phase || "创建对话") + "失败：" + String(err && err.message || err)); }
				finally { cardCreation.current = false; setBusy(false); }
			}
			React.useEffect(function () {
				function onAdjustCardStyle(event) {
					const detail = event.detail || {};
					if (busy || !detail.card || !detail.card.path) return;
					newCardConversation(detail.card, "edit", "调整人物卡文风", [], null, "我想调整这张人物卡的文风。请先询问我想改变哪些写法，再根据我的要求修改卡片。");
				}
				window.addEventListener("dsh-tavern-adjust-card-style", onAdjustCardStyle);
				return function () { window.removeEventListener("dsh-tavern-adjust-card-style", onAdjustCardStyle); };
			});
			React.useEffect(function () {
				function onOpenUserProfileTask(event) {
					if (event.detail) event.detail.handled = true;
					Promise.resolve(newCardConversation(null, "user-profile", "建立用户画像")).finally(function () { event.detail?.onSettled?.(); });
				}
				window.addEventListener("dsh-tavern-open-user-profile-task", onOpenUserProfileTask);
				return function () { window.removeEventListener("dsh-tavern-open-user-profile-task", onOpenUserProfileTask); };
			});
			React.useEffect(function () {
				function onDebugPlayChat(event) {
					const detail = event && event.detail ? event.detail : {};
					Promise.resolve().then(async function () {
						const target = await call("getPlayChatDebugTarget", { sessionId: detail.sourceSessionId });
						await newCardConversation(target.card, "debug-play", "调试游玩对话", [], { sourceSessionId: detail.sourceSessionId, turn: detail.turn });
						if (typeof detail.resolve === "function") detail.resolve();
					}).catch(function (error) {
						setError("打开卡片调试失败：" + String(error && error.message || error));
						if (typeof detail.reject === "function") detail.reject(error);
					});
				}
				window.addEventListener("dsh-tavern-debug-play-chat", onDebugPlayChat);
				return function () { window.removeEventListener("dsh-tavern-debug-play-chat", onDebugPlayChat); };
			});
			React.useEffect(function () {
				function onEditPreset(event) {
					const detail = event && event.detail ? event.detail : {};
					if (!detail.path) return;
					newCardConversation(null, "preset", "修改预设", [{ kind: "preset", path: detail.path, title: detail.title || detail.path }]);
				}
				window.addEventListener("dsh-tavern-edit-preset", onEditPreset);
				return function () { window.removeEventListener("dsh-tavern-edit-preset", onEditPreset); };
			});
			function formatTime(ts) {
				if (!ts) return "";
				const d = new Date(ts); return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
			}
			async function switchMode(nextMode) {
				playPrewarmRef.current.cancel();
				setUiMode(nextMode); setPicking(false); setMenuSession(null);
				const first = history.filter(function (item) {
					if (groupOfMode(item.mode) !== nextMode) return false;
					if (nextMode !== "play") return true;
					return (item.requestMode === "sillytavern" ? "sillytavern" : "dsh") === requestMode;
				})[0];
				if (first) {
					try { await openSessionWhenReady(first.sessionId); }
					catch (err) { setError("打开对话失败：" + String(err && err.message || err)); }
				}
				else if (nextMode === "card") openPicker();
				else openPicker();
			}
			async function switchPlayRequestMode(nextRequestMode) {
				if (!compatibilityAvailable && nextRequestMode === "sillytavern") return;
				playPrewarmRef.current.cancel();
				setUiMode("play"); setPicking(false); setMenuSession(null); setBusy(true); setError("");
				setRequestMode(nextRequestMode);
				window.localStorage.setItem("dsh-tavern-request-mode", nextRequestMode);
				try {
					const target = history.filter(function (item) {
						return isPlayMode(item.mode) && (item.requestMode === "sillytavern" ? "sillytavern" : "dsh") === nextRequestMode;
					})[0];
					if (!target) { props.navigation.clear(); openPicker(); return; }
					if (target.sessionId !== current) await openSessionWhenReady(target.sessionId);
				} catch (err) { setError("切换对话列表失败：" + String(err && err.message || err)); }
				finally { setBusy(false); }
			}
            async function rescueConversation(item) {
                if (busy || !await askConfirm("存档救援：仅在旧对话无法继续使用时操作。\n\n迁移玩家输入和剧情正文，并携带最后可用的 MVU 快照继续更新状态。快照可能落后于正文，迁移后请核对数值；MVU 卡缺少有效快照时会停止救援。新对话按故事模式继续，不恢复旧剧本进度。导入的历史不能回退或重新生成。原存档保留。\n\n确定迁移剧情到新对话？")) return;
                setBusy(true); setError(""); setMenuSession(null);
                const key = "dsh-tavern:rescue:" + item.chatId;
                try {
                    await playPrewarmRef.current.cancel();
                    let attempt;
                    try { attempt = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
                    if (!attempt) {
                        const workspaceId = await playWorkspaceResolverRef.current();
                        attempt = { operationId: window.crypto.randomUUID(), sessionId: await props.conversationHost.connectWorkspace(workspaceId) };
                        localStorage.setItem(key, JSON.stringify(attempt));
                    }
                    await waitForSessionSummary(attempt.sessionId);
                    await props.navigation.using(attempt.sessionId, async function () {
                    await ensureTavernPreset(attempt.sessionId, { kind: "play" });
                    const result = await call("rescueChatHistory", { ...attempt, sourceChatId: item.chatId });
                    const pending = { sessionId: result.sessionId, targetMode: result.mode || "story" };
                    setPendingOpen(pending); localStorage.removeItem(key);
                    await finishPendingOpen(pending);
                    });
                } catch (err) { setError("存档救援未完成，旧存档未修改：" + String(err.message || err)); }
                finally { setBusy(false); }
            }
			async function renameConversation(item, currentTitle) {
				setMenuSession(null);
				const title = await askTavernText({ title: "重命名对话", initialValue: currentTitle || item.cardName + "的新对话", maxLength: 80 });
				if (title === null || title === currentTitle) return;
				setBusy(true); setError("");
				try { await props.renameSession(item.sessionId, title); await refresh(); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function deleteConversation(item, currentTitle) {
				setMenuSession(null);
				if (!(await askConfirm("确定删除对话“" + (currentTitle || item.cardName + "的新对话") + "”吗？\n删除后将从酒馆历史中移除。"))) return;
				setBusy(true); setError("");
				try {
					try { await props.archiveSession(item.sessionId); }
                    catch (archiveError) { if (!isMissingSessionArchiveError(archiveError)) throw archiveError; }
                    const prepared = await call("prepareDeleteChats", { chatIds: [item.chatId] });
                    if (!prepared.results[0].ok) throw new Error(prepared.results[0].error);
					await call("deleteChat", { chatId: item.chatId });
					if (current === item.sessionId) {
						const next = history.filter(function (entry) {
							if (entry.sessionId === item.sessionId || groupOfMode(entry.mode) !== uiMode) return false;
							if (uiMode !== "play") return true;
							return (entry.requestMode === "sillytavern" ? "sillytavern" : "dsh") === requestMode;
						})[0];
						if (next) await openSessionWhenReady(next.sessionId);
						else { props.navigation.clear(); openPicker("cards"); }
					}
					await refresh();
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function forkConversation(item, currentTitle, turn, request = {}) {
				setMenuSession(null);
				setBusy(true); setError("");
				let targetSessionId = "";
				let forkCreated = false;
				try {
					const plan = await call("prepareConversationFork", { chatId: item.chatId, sessionId: item.sessionId, turn: Number(turn) || 0 });
					targetSessionId = await props.conversationHost.forkSession(item.sessionId, plan.atSeq);
                    await props.navigation.using(targetSessionId, async function () {
					await call("forkChat", {
						chatId: item.chatId,
						sessionId: item.sessionId,
						targetSessionId: targetSessionId,
						turn: plan.turn, sourceRevision: plan.sourceRevision, atSeq: plan.atSeq, route:request.route
					});
					forkCreated = true;
					const forkTitle = (currentTitle || item.cardName + "的新对话") + " · " + (request.route?.title || "分支");
					try { await props.renameSession(targetSessionId, forkTitle); }
					catch (renameError) { console.warn("dsh-tavern: 分叉已创建，但自动命名失败", renameError); }
					const pending = { sessionId: targetSessionId, targetMode: item.mode };
					setPendingOpen(pending);
					await finishPendingOpen(pending);
                    if(request.polish)await playControlsFeature.openProsePanel(targetSessionId);
                    });
                    return targetSessionId;
				} catch (err) {
					if (targetSessionId && !forkCreated) {
						try { await props.archiveSession(targetSessionId); }
						catch (archiveError) { if (!isMissingSessionArchiveError(archiveError)) console.warn("dsh-tavern: 清理分叉目标 Session 失败", archiveError); }
					}
					setError("分叉对话失败：" + String(err && err.message || err));
                    if(request.route || request.polish)throw err;
				} finally { setBusy(false); }
			}
			React.useEffect(function () {
				return tavernConversationForkRequests.bind(function (request) {
					if (busy) throw new Error("当前有其他操作正在进行，请稍后再分叉");
					const item = history.find(function (entry) { return entry.sessionId === request.sessionId && isPlayMode(entry.mode); });
					if (!item) throw new Error("找不到当前游玩存档");
					const summary = summaries[item.sessionId];
					const title = item.title || (summary && summary.displayTitle ? summary.displayTitle : item.cardName + "的新对话");
					return forkConversation(item, title, request.turn,request);
				});
			}, [history, summaries, busy]);
			async function exportCard(card) {
				try {
					const res = await call("exportCard", { path: card.path });
					const blob = new Blob([JSON.stringify(res.document, null, 2)], { type: "application/json" });
					const url = URL.createObjectURL(blob);
					const a = document.createElement("a");
					a.href = url; a.download = (card.name || "人物卡") + ".json";
					document.body.appendChild(a); a.click(); a.remove();
					URL.revokeObjectURL(url);
				} catch (err) { setError(String(err && err.message || err)); }
			}
			async function checkUpdate() {
				if(updateOperationRef.current)return;
				if (updateStatus.phase === "checking" || updateStatus.phase === "running") return;
				updateOperationRef.current=true;
				setUpdateStatus({ ...updateStatus, phase: "checking", host: updateStatus.host || "cli", checkedAt: Date.now(), error: "" });
				try {
					const result = await call("checkUpdate");
					if (result && result.status) setUpdateStatus(result.status);
				} catch (err) {
					setUpdateStatus({ ...updateStatus, phase: "check-failed", host: updateStatus.host || "cli", error: String(err && err.message || err) });
					tavernErrorHub.report("检查更新", err);
				} finally { updateOperationRef.current=false; }
			}
			async function performUpdate() {
				if(updateOperationRef.current)return;
				if (updateStatus.phase !== "update-available") return;
				if (!(await askConfirm("更新期间会短暂断开，人物卡、资料和对话数据不会受到影响。\n确定更新到 GitHub 最新版吗？"))) return;
				updateStartedAtRef.current = Date.now();
				updateOperationRef.current=true;
				setUpdateStatus({ ...updateStatus, phase: "running", host: updateStatus.host || "cli", startedAt: updateStartedAtRef.current });
				try {
					const result = await call("startUpdate");
					if (result && result.status) setUpdateStatus(result.status);
				} catch (err) {
					setUpdateStatus({ phase: "failed", host: updateStatus.host || "cli", error: String(err && err.message || err) });
					tavernErrorHub.report("插件更新", err);
				} finally { updateOperationRef.current=false; }
			}
			// A chat removed with its card never stays on screen, also while collapsed (upstream ba65bd02).
			removedChatsHandler.current = function (sessionIds) {
				if (!sessionIds.includes(current)) return;
				props.navigation.clear();
				const next = history.find(function (item) {
					if (sessionIds.includes(item.sessionId) || groupOfMode(item.mode) !== uiMode) return false;
					return uiMode !== "play" || (item.requestMode === "sillytavern" ? "sillytavern" : "dsh") === requestMode;
				});
				if (next) openSessionWhenReady(next.sessionId).catch(function (err) { setError(String(err && err.message || err)); });
				else openPicker("cards");
			};
			const h = React.createElement;
			const visibleHistory = history.filter(function (item) {
				if (groupOfMode(item.mode) !== uiMode || !historyPrefs.visible(item)) return false;
				if (uiMode !== "play") return true;
				return (item.requestMode === "sillytavern" ? "sillytavern" : "dsh") === requestMode;
			});
            async function openHistoryItem(item) {
                if (busy || historyOpening.current) return;
                historyOpening.current = item.sessionId;
                setOpeningHistoryId(item.sessionId); setBusy(true); setError("");
                const summary = summaries[item.sessionId];
                try {
                    if (summary && summary.blank) await call('ensureOpening', {sessionId:item.sessionId});
                    await openSessionWhenReady(item.sessionId);
                } catch (err) { setError(String(err && err.message || err)); }
                finally { historyOpening.current = null; setOpeningHistoryId(''); setBusy(false); }
            }

			function renderHistoryRow(item) {
				const summary = summaries[item.sessionId];
				const title = item.title || (summary && summary.displayTitle ? summary.displayTitle : (item.cardName + "的新对话"));
				return h(React.Fragment, { key: item.sessionId }, h("div", { className: "dsh-tavern-side-row" + (current === item.sessionId ? " active" : "") },
					managing ? h("input", { type: "checkbox", checked: selectedChats.includes(item.chatId), disabled: busy, "aria-label": "选择对话：" + title, onChange: function () { toggleChatSelection(item.chatId); } }) : null,
					h("button", { className: "dsh-tavern-side-row-main", title: title, "data-tavern-session-id": item.sessionId, disabled: busy, onClick: async function () {
					if (managing) { toggleChatSelection(item.chatId); return; }
					await openHistoryItem(item);
				} },
					h("div", { className: "dsh-tavern-side-row-name" }, openingHistoryId === item.sessionId ? "正在打开 · " + title : historyPrefs.only && item.cardName ? item.cardName+" · "+title : title),
					h("div", { className: "dsh-tavern-side-row-meta" }, h("span", null, item.mode === "card" ? (item.cardPath ? ("已创建：" + item.cardName) : "尚未创建正式人物卡") : modeLabel(item.mode || "story")), h("span", null, formatTime(item.lastOpenedAt || (summary ? summary.updatedAt : item.updatedAt))))
					),
					!managing ? historyPrefs.star(item.sessionId,title) : null,
                    item.storageHealth?h(TavernSessionHealth,{item,api:call,onChanged:refresh}):null,
					!managing ? h("button", { className: "dsh-tavern-side-row-more", title: "对话操作", "aria-expanded": menuSession === item.sessionId ? "true" : "false", onClick: function () { setMenuSession(menuSession === item.sessionId ? null : item.sessionId); } }, "⋯") : null,
					!managing && menuSession === item.sessionId ? h("div", { className: "dsh-tavern-side-row-menu", ref: historyMenu },
						isPlayMode(item.mode || "story") ? h("button", { disabled: busy, onClick: () => rescueConversation(item) }, "存档救援") : null,
						h("button", { disabled: busy, onClick: function () { renameConversation(item, title); } }, "重命名"),
						h("button", { className: "danger", disabled: busy, onClick: function () { deleteConversation(item, title); } }, "删除")
					) : null
				), h(tavernRetirementNotices.Row, { parentSessionId: item.sessionId }));
			}
			const rows = uiMode !== "play" || historyPrefs.only ? visibleHistory.map(renderHistoryRow) : groupTavernHistory(visibleHistory, summaries).map(function (group) {
				const expanded = historyGroupState[group.key] === true;
				return h("section", { key: group.key, className: "dsh-tavern-history-group" },
					h("button", { className: "dsh-tavern-history-group-toggle", "aria-expanded": expanded, title: group.path || group.name,
						onClick: function () { setHistoryGroupState(previous => ({ ...previous, [group.key]: !expanded })); setMenuSession(null); }
					}, h("span", { "aria-hidden": true }, expanded ? "▾" : "▸"), h("span", { className: "dsh-tavern-history-group-name" }, group.name), h("span", { className: "dsh-tavern-history-group-count" }, group.items.length), group.items.some(item=>item.storageHealth)?h("span",{role:"status",title:"展开查看存档状态"}," · 有存档需检查"):null),
					expanded ? h("div", { className: "dsh-tavern-history-group-items" }, group.items.map(renderHistoryRow)) : null);
			});
			const selectedOpening = openingPicker && openingPicker.openings[openingPicker.index];
			const pickerError = error ? h("div", { className: "dsh-tavern-picker-error", role: "alert" },
				h("div", null, error),
				pendingOpen ? h("button", { className: "dsh-tavern-btn", disabled: busy, style: { marginTop: "8px" }, onClick: retryPendingOpen }, "重新连接已创建的对话") : null
			) : null;
			const importChoice = chatImport && openingPicker && chatImport.cardPath === openingPicker.card.path ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("span", null, "导入到：" + openingPicker.card.name)),
				h("div", { className: "dsh-tavern-greeting-preview" },
					h("p", null, "文件：" + chatImport.fileName), h("p", null, "共 " + chatImport.preview.count + " 条消息"),
					h("label", null, "玩家称呼", h("input", { value: chatImport.userName, maxLength: 80, disabled: busy, onChange: function (event) { setChatImport(Object.assign({}, chatImport, { userName: event.target.value })); } })),
					h("p", null, "最后一条消息："), h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, chatImport.preview.lastMessage),
					h("p", null, "将创建独立对话，使用这张人物卡及其关联世界书。"),
					chatImport.preview.warnings.map(function (warning, index) { return h("p", { key: index }, warning); }),
					chatImport.preview.incompatible ? h("label", null, h("input", { type: "checkbox", checked: chatImport.textOnly, disabled: busy, onChange: function (event) { setChatImport(Object.assign({}, chatImport, { textOnly: event.target.checked })); } }), "变量结构不兼容：仅导入正文，使用人物卡初值（也可返回换卡）") : h("p", null, chatImport.preview.hasMvu ? "将恢复 MVU 状态" : "将导入聊天正文")),
				h("div", { className: "dsh-tavern-picker-foot" },
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setChatImport(null); setError(""); } }, "返回"),
					h("button", { className: "dsh-tavern-question-primary", disabled: busy || Boolean(pendingOpen) || (chatImport.preview.incompatible && !chatImport.textOnly), onClick: importConversation }, busy ? "正在导入…" : "导入并打开"))) : null;
			const openingChoice = importChoice || (openingPicker ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: backToCards }, "← 返回"), h("span", null, openingPicker.card.name + " · 游戏准备"), h("button", { className: "dsh-tavern-btn", disabled: busy, "aria-expanded": !openingSettings.collapsed, onClick: openingSettings.toggle }, openingSettings.collapsed ? "展开设置" : "折叠设置"), h("span", { className: "dsh-tavern-spacer" }), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: closePicker }, "关闭")),
				busy ? h("div", { className: "dsh-tavern-session-switching", role: "status", "aria-live": "polite" }, openingPicker.preparing ? "正在准备开场与脚本资源…" : "正在完成游戏初始化…", openingPicker.preparing ? h("div", { style: { marginTop: "8px", fontSize: "13px", opacity: .75 } }, "正在处理开场预览并初始化脚本；可复用的资源会从本机缓存读取。") : null) : null,
					selectedOpening ? h("div", { className: "dsh-tavern-opening-settings", hidden: openingSettings.collapsed },
						h("label", { className: "dsh-tavern-player-name" }, h("span", null, "故事中的玩家称呼（可选）"), h("input", { value: openingPicker.userName ?? "", maxLength: 80, autoFocus: true, placeholder: "你", disabled: busy || Boolean(openingPicker.retrySessionId), onChange: function (event) { const userName = event.target.value; setOpeningPicker(function (current) { return current ? Object.assign({}, current, { userName: userName }) : current; }); } })),
						h("div", { className: "dsh-tavern-player-name-help" }, "可以填写姓名、昵称或身份；默认沿用你上次使用的称呼，也可以在这里针对本局修改。开场白预览会随之更新。")
					) : null,
				openingPicker.openings.length > 1 ? h("div", { className: "dsh-tavern-greeting-nav" },
					h("button", { className: "dsh-tavern-btn", disabled: busy || Boolean(openingPicker.retrySessionId), "aria-label": "上一条开场白", onClick: function () { setOpeningPicker(Object.assign({}, openingPicker, { index: (openingPicker.index - 1 + openingPicker.openings.length) % openingPicker.openings.length })); } }, "← 上一开场"),
					h("div", { className: "dsh-tavern-greeting-count" }, (openingPicker.index + 1) + " / " + openingPicker.openings.length),
					h("button", { className: "dsh-tavern-btn", disabled: busy || Boolean(openingPicker.retrySessionId), "aria-label": "下一条开场白", onClick: function () { setOpeningPicker(Object.assign({}, openingPicker, { index: (openingPicker.index + 1) % openingPicker.openings.length })); } }, "下一开场 →")
				) : (!openingPicker.preparing && openingPicker.openings.length === 0 ? h("div", { className: "dsh-tavern-side-empty" }, "这张人物卡没有开场白，将从空白场景开始。") : null),
				selectedOpening ? h("div", {
					// A new card must not inherit the previous card's visible iframe/height
					// while its own pending document and scripts are still preparing.
					key: openingPicker.card.path + ":" + selectedOpening.id,
					className: "dsh-tavern-greeting-preview",
					// The pinned host renderer drops unknown boolean attributes.
					// A present empty attribute activates native inert across versions.
					inert: busy || openingPicker.retrySessionId ? "" : undefined,
					"aria-disabled": busy || Boolean(openingPicker.retrySessionId) || undefined,
					role: "region",
					"aria-label": openingPicker.card.name + "开场白预览"
				}, renderTavernProjection(selectedOpening.projection, {
					streaming: false,
					codeLabels: { copyLabel: "复制", copiedLabel: "已复制" },
					mentions: undefined,
					sessionId: "",
					turn: 1,
					helperContext: selectedOpening.helperContext,
					openingPreview: selectedOpening.openingPreview,
                    onSubmitOpening: function (text, command) {
                        if (busy) throw new Error("正在开始游戏，请先完成当前开局");
                        if (openingPicker.retrySessionId) throw new Error("请通过游戏准备中的重试开局续接");
                        return newConversation(openingPicker.card, null, selectedOpening.id, openingPicker.userName || "你", text, command);
                    },
					onSelectOpening: function (id) {
						if (busy || openingPicker.retrySessionId) throw new Error("正在开始游戏，请先完成当前开局");
						const index = openingPicker.openings.findIndex(function (opening) { return opening.id === id; });
						if (index < 0) throw new Error("人物卡开场白不存在");
						setOpeningPicker(Object.assign({}, openingPicker, { index: index }));
					},
					trustedCardMode: openingPicker.trustedCardMode
				})) : null,
				h("div", { className: "dsh-tavern-picker-foot", style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "24px", flexWrap: "wrap" } }, h("input", { ref: chatImportFile, type: "file", accept: ".jsonl", style: { display: "none" }, onChange: function (event) { previewChatImport(event.target.files && event.target.files[0]); event.target.value = ""; } }), h("div", { style: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "6px" } }, h("button", { className: "dsh-tavern-btn", disabled: busy || Boolean(openingPicker.retrySessionId), onClick: function () { chatImportFile.current.click(); } }, "导入聊天记录"), h("small", { style: { opacity: .7 } }, "（必须和人物卡匹配）")), h("button", { className: "dsh-tavern-question-primary", disabled: busy || openingPicker.preparing || (openingPicker.openings.length > 0 && !selectedOpening), onClick: function () { newConversation(openingPicker.card, null, selectedOpening ? selectedOpening.id : "", openingPicker.userName || "你").catch(function () {}); } }, openingPicker.retrySessionId ? "重试开局" : "开始新游戏"))
			) : null);
			const playPicker = h("div", { ref: openingSettings.ref, className: "dsh-tavern-card-picker" }, h(TavernImportFeedback,{result:importFeedback}), pickerError, openingPicker ? openingChoice : h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("span", null, "选择人物卡 · 开始游玩"), h("span", { className: "dsh-tavern-spacer" }), h(MobileCardImportButton, { inputRef: fileRef, disabled: busy, onImported: async function () { await refresh(); notifyDataChanged(["cards"]); } }), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: closePicker }, "关闭")),
				h("input", { ref: fileRef, type: "file", accept: ".png,.json", style: { display: "none" }, onChange: function (e) { const f = e.target.files && e.target.files[0]; if (f) importCard(f); e.target.value = ""; } }),
				organization.toolbar(),
				organization.visible.length ? h(React.Fragment, null, h("div", { className: "dsh-tavern-side-empty", style: { padding: "4px 6px" } }, "已绑定剧本的人物卡将按剧本推进；未绑定的按自由故事推进。可在“资源管理 → 剧本”中编辑绑定。"), h("div",{className:organization.gallery?"dsh-gallery-grid":"dsh-gallery-list"},organization.renderCards(function (card) { return h("div", { key: card.path, className: "dsh-tavern-card-pick-wrap" },
					cardBatch.checkbox(card), !cardBatch.managing ? organization.rowTools(card, {omitMenu:true}) : null,
					h("button", { className: "dsh-tavern-card-pick" + (card.hasImage ? " with-image" : "") + (cardBatch.managing && cardBatch.isSelected(card.path) ? " selected" : ""), disabled: busy || (!cardBatch.managing && Boolean(card.readError)), onClick: function () { if (cardBatch.managing) cardBatch.toggle(card.path); else preparePlayConversation(card); } }, h(TavernCardListContent, { card: card, showFile:duplicateCardNames.has(card.name), detail: card.script ? ("剧本：" + card.script.title) : "自由故事（未绑定剧本）", extra: !card.readError && !cardBatch.managing ? "选择人物卡 →" : "" })),
					!cardBatch.managing ? cardDetails(card, true) : null
				); }))) : h("div", { className: "dsh-tavern-empty" }, cards.length ? "没有符合筛选条件的人物卡" : "还没有人物卡。\n点“导入人物卡”添加 PNG/JSON 卡片。")
			));
			const cardEditRows = cards.length ? cards.map(function (card) { return h("div", { key: card.path, className: "dsh-tavern-card-pick-wrap" },
				h("button", { className: "dsh-tavern-card-pick" + (card.hasImage ? " with-image" : ""), disabled: busy || Boolean(card.readError), onClick: function () { newCardConversation(card, cardEntry === "gentle" ? "gentle" : "edit", cardEntry === "gentle" ? "人物卡温和改写" : "修改人物卡"); } }, h(TavernCardListContent, { card: card, showFile:true, detail: cardEntry === "gentle" ? "另存温和副本，再配置试玩案例" : "选择这张人物卡开始修改" }))
			); }) : h("div", { className: "dsh-tavern-empty" }, "还没有人物卡，可先在空白工作台中创建。");
			const cardMvuRows = cards.length ? cards.map(function (card) { return h("div", { key: card.path, className: "dsh-tavern-card-pick-wrap" },
				h("button", { className: "dsh-tavern-card-pick" + (card.hasImage ? " with-image" : ""), disabled: busy || Boolean(card.readError), onClick: function () { newCardConversation(card, "mvu", "把人物卡转成 MVU 版"); } }, h(TavernCardListContent, { card: card, showFile:true, detail: "转换为 MVU 变量驱动；效果取决于人物卡与脚本，转换后需要试玩核对" }))
			); }) : h("div", { className: "dsh-tavern-empty" }, "还没有人物卡，可先导入一张需要转换的卡。");
			const chosenInitialResources = Object.keys(selectedInitialResources).map(function (key) { return selectedInitialResources[key]; });
			function initialResourceGroup(title, items) {
				return h(React.Fragment, null,
					h("div", { className: "dsh-tavern-picker-group" }, title + " · " + items.length),
					items.length ? items.map(function (item) {
						const key = item.kind + ":" + item.path;
						const selected = !!selectedInitialResources[key];
						return h("button", { key: item.kind + ":" + item.path, className: "dsh-tavern-card-pick" + (selected ? " selected" : ""), "aria-pressed": selected ? "true" : "false", disabled: busy, onClick: function () { toggleInitialResource(item); } }, h("b", null, (selected ? "✓ " : "") + item.title), h("span", null, item.detail || (item.chunkCount ? item.chunkCount + " 块" : "可作为人物卡参考资料")));
					}) : h("div", { className: "dsh-tavern-side-empty", style: { padding: "8px" } }, "暂无")
				);
			}
				const initialResourceTitle = cardEntry === "worldbook" ? "世界书" : cardEntry === "preset" ? "预设" : "剧本";
			const initialResourcePicker = initialResources.length ? h(React.Fragment, null,
				initialResourceGroup(initialResourceTitle, initialResources),
				h("div", { className: "dsh-tavern-picker-foot" }, h("button", { className: "dsh-tavern-question-primary", disabled: busy || !chosenInitialResources.length, onClick: function () {
						if (cardEntry === "script") newCardConversation(null, "script", "修改剧本", chosenInitialResources);
					else if (cardEntry === "worldbook") newCardConversation(null, "worldbook", "修改世界书", chosenInitialResources);
					else if (cardEntry === "preset") newCardConversation(null, "preset", "修改预设", chosenInitialResources);
						else newCardConversation(null, "extract", "从剧本新建人物卡", chosenInitialResources);
				} }, "用已选 " + chosenInitialResources.length + (cardEntry === "script" || cardEntry === "extract" ? " 份剧本开始" : " 项开始")))
			) : h("div", { className: "dsh-tavern-empty" }, "暂无可选" + initialResourceTitle + "，可点击右上角导入。");
			const initialImportLabel = cardEntry === "worldbook" ? "导入世界书" : cardEntry === "preset" ? "导入预设" : cardEntry === "extract" || cardEntry === "script" ? "导入剧本" : "";
			const initialImportAccept = cardEntry === "worldbook" || cardEntry === "preset" ? ".json,application/json" : ".txt,.md,.json,.epub,text/plain,text/markdown,application/json,application/epub+zip";
			const cardPicker = h("div", { className: "dsh-tavern-card-picker" }, h(TavernImportFeedback,{result:importFeedback}), pickerError,
				busy ? h("p", { role: "status" }, "正在准备创作对话，请稍候…") : null,
				h("div", { className: "dsh-tavern-card-picker-head" }, cardEntry ? h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { if (!busy) setCardEntry(""); } }, "← 返回") : h("span", null, "选择起始任务"), cardEntry === "extract" ? h("span", null, "选择初始剧本（至少 1 份）") : cardEntry === "mvu" ? h("span", null, "选择要转换的人物卡") : cardEntry === "script" || cardEntry === "worldbook" || cardEntry === "preset" ? h("span", null, "选择一个编辑目标") : null, h("span", { className: "dsh-tavern-spacer" }), cardEntry === "edit" || cardEntry === "gentle" || cardEntry === "mvu" ? h(MobileCardImportButton, { inputRef: fileRef, disabled: busy, onImported: async function () { await refresh(); notifyDataChanged(["cards"]); } }) : null, initialImportLabel ? h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { initialImportRef.current && initialImportRef.current.click(); } }, initialImportLabel) : null, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: closePicker }, "关闭")),
				h("input", { ref: fileRef, type: "file", accept: ".png,.json", style: { display: "none" }, onChange: function (e) { const f = e.target.files && e.target.files[0]; if (f) importCard(f); e.target.value = ""; } }),
				h("input", { ref: initialImportRef, type: "file", accept: initialImportAccept, style: { display: "none" }, onChange: function (e) { const f = e.target.files && e.target.files[0]; if (f) importInitialResource(f, cardEntry); e.target.value = ""; } }),
					(cardEntry === "edit" || cardEntry === "gentle") ? cardEditRows : cardEntry === "mvu" ? cardMvuRows : cardEntry === "extract" || cardEntry === "script" || cardEntry === "worldbook" || cardEntry === "preset" ? initialResourcePicker : h(React.Fragment, null,
						h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { setCardEntry("edit"); } }, h("b", null, "让 AI 修改人物卡"), h("span", null, "先选择人物卡，再追加修改任务提示词")),
						h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { setCardEntry("gentle"); } }, h("b", null, "让 AI 温和改写人物卡"), h("span", null, "人物卡被模型拒绝输出时，适当改写为温和版本，减少拒绝并实测效果")),
						h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { setCardEntry("mvu"); } }, h("b", null, "让 AI 把人物卡转成 MVU 版"), h("span", null, "转换为 MVU 变量驱动；效果取决于人物卡与脚本，转换后需要试玩核对")),
						h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { openResourcePicker("extract"); } }, h("b", null, "让 AI 从剧本新建人物卡"), h("span", null, "先选择至少一份剧本，再进入工作台")),
						h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { openResourcePicker("script"); } }, h("b", null, "让 AI 修改剧本"), h("span", null, "先选择一份剧本，再进入工作台修改工作版")),
					h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { openResourcePicker("worldbook"); } }, h("b", null, "让 AI 修改世界书"), h("span", null, "先选择一本世界书，再进入工作台按条目修改")),
					h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { openResourcePicker("preset"); } }, h("b", null, "让 AI 修改预设"), h("span", null, "先选择一个预设，交给创作助手阅读和修改")),
					h("button", { className: "dsh-tavern-card-pick", disabled: busy, onClick: function () { newCardConversation(null); } }, h("b", null, "空白 AI 创作"), h("span", null, "不追加任务提示词，自由使用创作助手的完整功能"))
				)
			);
			const updateMessage = updateStatus.phase === "local-build"
				? (updateStatus.notice || "这是本地修复版，已关闭应用内更新；请按交付说明更新。")
				: updateStatus.phase === "checking"
				? "正在通过 jsDelivr 检查最新构建…"
				: updateStatus.phase === "up-to-date"
					? "✓ 未发现更新构建"
				: updateStatus.phase === "update-available"
					? "发现新构建 " + ((updateStatus.latestCommit || "").slice(0, 7) || updateStatus.latestVersion || "")
				: updateStatus.phase === "running"
				? "正在下载并安装，期间页面可能暂时断开… 如果较长时间仍未更新完成，建议重新安装一次；检测到 Git 时只会下载运行所需代码。"
				: updateStatus.phase === "installed-restart-required"
					? (updateStatus.error || "程序文件已更新，但自动重启失败。请手动重启 DSH Tavern。")
				: updateStatus.phase === "restart-required"
					? "请重启 DSH Desktop 以加载新版插件。"
				: updateStatus.phase === "completed"
					? (updateStatus.host === "desktop"
						? "更新完成，请重启 DSH Desktop。"
						: updateStatus.host === "android"
							? "Android 更新完成，3088 服务已重启；如移动端界面未更新，请重启 DSHA。"
							: "更新完成，请刷新页面。")
					: updateStatus.phase === "failed" || updateStatus.phase === "check-failed"
						? (updateStatus.error || "更新失败，请稍后重试。")
						: "尚未检查更新";
			const currentVersionLabel = updateStatus.currentVersion && updateStatus.currentVersion !== "unknown" ? "v" + updateStatus.currentVersion : "版本未知";
			const currentCommitLabel = (updateStatus.currentCommit || "").slice(0, 7) || "构建未知";
			const updateHostLabel = updateStatus.host === "desktop" ? "Desktop 版" : (updateStatus.host === "android" ? "Android 版" : "命令行版");
			const checkingOrRunning = updateStatus.phase === "checking" || updateStatus.phase === "running" || updateStatus.phase === "loading";
			// Z89: a local repair build offers no in-app check or update at all.
			const updateActions = updateStatus.phase === "local-build" ? null : updateStatus.phase === "update-available"
				? h("div", { className: "dsh-tavern-update-actions" },
					h("button", { className: "dsh-tavern-update-button", onClick: checkUpdate }, "检查更新"),
					h("button", { className: "dsh-tavern-update-button primary", onClick: performUpdate }, "进行更新"))
				: h("div", { className: "dsh-tavern-update-actions" },
					h("button", { className: "dsh-tavern-update-button", disabled: checkingOrRunning || updateStatus.phase === "restart-required" || updateStatus.phase === "installed-restart-required", onClick: checkUpdate }, updateStatus.phase === "checking" ? "正在检查…" : (updateStatus.phase === "running" ? "正在更新…" : (updateStatus.phase === "installed-restart-required" ? "请手动重启" : (updateStatus.phase === "restart-required" ? "重启 Desktop 后可用" : "检查更新")))));
			const recentPlay = history.find(item => isPlayMode(item.mode || 'story') && (item.requestMode === 'sillytavern' ? 'sillytavern' : 'dsh') === requestMode);
            const home = homeTarget ? ReactDom.createPortal(h('section', {className:'dsh-tavern-home','aria-label':'酒馆首页'},
                h('p',{className:'dsh-tavern-home-brand'},'DSH Tavern'),
                h('h1',null,uiMode === 'play' ? '下一段故事，从这里开始' : '创作你的故事世界'),
                h('p',null,uiMode === 'play' ? '选择人物卡，开始游玩；也可以继续已有故事。' : '选择创作任务，让 AI 帮你修改人物卡、预设或世界书。'),
                uiMode === 'play' && recentPlay ? h('button',{className:'dsh-tavern-btn primary',disabled:busy,'aria-busy':openingHistoryId === recentPlay.sessionId,onClick:()=>openHistoryItem(recentPlay)},(openingHistoryId === recentPlay.sessionId ? '正在打开 · ' : '继续最近游玩 · ')+(recentPlay.title || summaries[recentPlay.sessionId]?.displayTitle || recentPlay.cardName || '未命名对话')) : null,
                h('button',{className:'dsh-tavern-btn'+(uiMode === 'play' && recentPlay ? '' : ' primary'),disabled:busy,onClick:openPicker},uiMode === 'play' ? '选择人物卡开始游玩' : '选择 AI 创作任务'),
                uiMode === 'play' ? h('div',{className:'dsh-tavern-home-secondary'},
                    h(MobileCardImportButton,{inputRef:homeImport,disabled:busy,onImported:async()=>{await refresh();notifyDataChanged(['cards']);}}),
                    h('input',{ref:homeImport,type:'file',accept:'.png,.json',hidden:true,onChange:event=>{const file=event.target.files?.[0];if(file)importCard(file);event.target.value='';}}),
                    h(TavernGamePackageImport,{disabled:busy,onError:setError,onImported:finishPendingOpen})) : null,
                h('div',{className:'dsh-tavern-home-resources','aria-label':'手动资源管理'},
                    h('span',null,'手动管理资源'),
                    ...[['cards','人物卡'],['presets','预设'],['worldbooks','世界书'],['resources','剧本']].map(([kind,label]) =>
                        h('button',{key:kind,className:'dsh-tavern-btn',disabled:busy,onClick:()=>openManualResourceLibrary(kind)},label))),
                !picking && error ? h('p',{role:'alert',className:'dsh-card-error'},error) : null,
                !picking ? h(TavernImportFeedback,{result:importFeedback}) : null
            ),homeTarget) : null;
            const picker = picking ? h(TavernPickerDialog, {opener:pickerOpener.current,busy,onClose:closePicker,label:uiMode === 'play' ? (openingPicker ? '游戏准备' : '选择人物卡开始游玩') : '选择创作工作台起始任务'},uiMode === 'play' ? playPicker : cardPicker) : null;
            const resourceWorkspace = h(TavernManualResourceWorkspace, {key:'manual-resources',archiveSession:props.archiveSession});
			if (collapsed) return h(React.Fragment, null, resourceWorkspace, home, picker,
				h(TavernErrorCenter),
				h("div", { className: "dsh-tavern-sidebar collapsed" },
					h("button", { className: "dsh-tavern-side-icon", title: "展开侧栏", onClick: props.toggleSidebar }, "🍺"),
					h("button", { className: "dsh-tavern-side-icon", title: "新建对话（跟随当前模式）", disabled:busy, onClick: function () { openPicker("cards"); } }, "＋")
				)
			);
            return h(React.Fragment, null, resourceWorkspace, home, h(TavernErrorCenter), h("div", { className: "dsh-tavern-sidebar", style: { position: "relative", width: props.embedded ? "100%" : props.width + "px" } },
				h("div", { className: "dsh-tavern-side-head" }, h("div", { className: "dsh-tavern-side-brand" }, "🍺 DSH Tavern"), props.embedded ? null : h("button", { className: "dsh-tavern-side-icon", title: "收起侧栏", onClick: props.toggleSidebar }, "◧")),
				h("div", { className: "dsh-tavern-mode-switch" },
					h("button", { className: uiMode === "play" && requestMode === "dsh" ? "active" : "", disabled: busy, onClick: function () { switchPlayRequestMode("dsh"); } }, "游玩"),
					h("button", { className: uiMode === "card" ? "active" : "", disabled: busy, onClick: function () { switchMode("card"); } }, "创作工作台")
				),
				h("button", { className: "dsh-tavern-side-new", disabled: busy, onClick: function () { openPicker(); } }, uiMode === "play" ? (requestMode === "sillytavern" ? "＋ 选择人物卡 · 新开兼容对话" : "＋ 选择人物卡 · 新开游玩") : "＋ 新建 AI 创作对话"),
                h('button',{className:'dsh-tavern-btn dsh-tavern-resource-entry',disabled:busy,onClick:()=>openManualResourceLibrary('cards')},'资源管理'),
				uiMode === "play" ? h(TavernGamePackageImport, {disabled:busy,onError:setError,onImported:finishPendingOpen}) : null,
				uiMode === "play" && requestMode === "sillytavern" ? h("div", { className: "dsh-tavern-compatibility-notice" },
					h("strong", null, "兼容模式实验"),
					h("div", null, "按 SillyTavern 语义构造正文请求。未选择外部预设时自动使用内置纯净预设；选择后使用整份外部预设。请与普通游玩分别新建对话做对照。")
				) : null,
				h("div", { className: "dsh-tavern-side-title dsh-tavern-history-heading" },
					h("span", null, uiMode === "play" ? (requestMode === "sillytavern" ? "兼容对话" : "游玩历史") : "创作历史"),
					visibleHistory.length || managing ? h("button", { className: "dsh-tavern-history-action", disabled: busy, onClick: function () { setManaging(!managing); setSelectedChats([]); setMenuSession(null); setDeleteNotice(""); } }, managing ? "取消" : "批量删除") : null),
				historyPrefs.controls(managing),
                managing ? h("div", { className: "dsh-tavern-history-selection" },
					h("button", { className: "dsh-tavern-history-action", disabled: busy || !visibleHistory.length, onClick: function () { setSelectedChats(visibleHistory.map(function (item) { return item.chatId; })); } }, "全选"),
					h("span", null, "已选 " + visibleHistory.filter(function (item) { return selectedChats.includes(item.chatId); }).length)) : null,
				h("div", { className: "dsh-tavern-side-list"+(historyPrefs.compact?" compact":"") }, rows.length ? rows : h("div", { className: "dsh-tavern-side-empty" }, historyPrefs.only ? "此模式还没有收藏。点击查看全部，再用星标收藏对话。" : uiMode === "play" ? (requestMode === "sillytavern" ? "还没有兼容对话。\n选择人物卡开始；未选择外部预设时自动使用内置纯净预设。" : "还没有游玩对话。\n选择人物卡开始；绑定剧本的卡会按剧本推进。") : "还没有创作工作台对话。\n选择任务或空白开始，再向 AI 描述你的要求。")),
				managing ? h("button", { className: "dsh-tavern-btn", style: { flexShrink: 0, margin: "8px 12px", color: "#e57373" }, disabled: busy || !visibleHistory.some(function (item) { return selectedChats.includes(item.chatId); }), onClick: deleteSelectedConversations }, busy ? "正在删除…" : "删除所选（" + visibleHistory.filter(function (item) { return selectedChats.includes(item.chatId); }).length + "）") : null,
				deleteNotice ? h("div", { role: "status", style: { padding: "4px 12px" } }, deleteNotice) : null,
				!picking && error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, error) : null,
				!picking ? h(TavernImportFeedback,{result:importFeedback}) : null,
				h("div", { className: "dsh-tavern-update" },
					h("div", { className: "dsh-tavern-update-identity" }, "DSH Tavern " + currentVersionLabel + " · " + currentCommitLabel + " · " + updateHostLabel),
					updateActions,
					h("div", { className: "dsh-tavern-update-status" + (updateStatus.phase === "failed" || updateStatus.phase === "check-failed" ? " error" : "") }, updateMessage)
				),
				picker
			));
		}

		function register(input) {
			const ctx = input.ctx;
			const slots = input.slots;
			const uiConversation = ctx.get("uiConversation") || ctx.get("conversation");
			ctx.effect(function () {
				document.body.classList.add("dsh-tavern-shell-active");
				const releaseLandingStyles = installTavernLandingStyles(document);
				return function () { releaseLandingStyles(); document.body.classList.remove("dsh-tavern-shell-active"); };
			}, "dsh-tavern: shell marker");
			ctx.effect(() => slots.inject("sidebar.workspaces", () => slots.register(
				{ name: "sidebar.workspaces", priority: -1 },
				function (props) { return React.createElement(TavernSidebar, Object.assign({}, props, {
					collapsed: !props.wide,
					embedded: true,
					sessions: ctx.sessions,
                    navigation: tavernHostNavigationFor(ctx),
					workspaces: ctx.workspaces,
					conversationHost: createConversationHostAdapter(ctx),
                    executeSlash: createTavernFrameSlashExecutor(ctx),
					renameSession: async function (sessionId, title) {
						const result = await tavernHostNavigationFor(ctx).using(sessionId, reference => {
                            if (!reference.binding?.session) throw new Error("找不到该对话");
                            return reference.binding.session.rename(title);
                        });
						if (!result.ok) throw new Error(result.error.message);
						await rpc("renameConversation", { sessionId, title }, sessionId);
						notifyTavernDataChanged(["sessions"], "conversation.rename");
					},
					archiveSession: function (sessionId) { return tavernHostNavigationFor(ctx).archive(sessionId); },
					toggleSidebar: function () { if (props.wide) ctx.layout.toggleSidebar(); else props.expandSidebar(); },
					openStatusTab: function (sessionId) { ctx.betterSidebar.openTab({ type: "dsh-tavern:status" }, { sessionId: sessionId }); },
					openCardLibraryTab: function (sessionId) { ctx.betterSidebar.openTab({ type: "dsh-tavern:cards" }, { sessionId: sessionId }); ctx.betterSidebar.updateTab("dsh-tavern:cards", { meta: null }); },
					openPresetLibraryTab: function (sessionId) { ctx.betterSidebar.openTab({ type: "dsh-tavern:presets" }, { sessionId: sessionId }); },
					openWorldBookLibraryTab: function (sessionId) { ctx.betterSidebar.openTab({ type: "dsh-tavern:worldbooks" }, { sessionId: sessionId }); },
					openResourcesTab: function (sessionId) { ctx.betterSidebar.openTab({ type: "dsh-tavern:resources" }, { sessionId: sessionId }); },
					appendMention: input.appendMention,
					injectTaskPrompt: input.injectTaskPrompt,
					cleanWorkspaceDraft: input.cleanWorkspaceDraft
				})); }
			)), "dsh-tavern: Tavern workspace browser");
		}
		return Object.freeze({ register: register });
		}
		const tavernShellFeature = createTavernShellFeatureModule();

		function sceneImageRequestId() {
			// LAN HTTP deployments may not expose crypto.randomUUID. This identifies a
			// request, not an authentication secret; no secure-context API is required.
			return "scene-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
		}
		function sceneImageStageLabel(record) {
			return record && record.cancelRequestedAt ? "正在取消…" : record && record.stage === "queued" ? "排队等待生图…" : record && record.stage === "saving" ? "保存图片…" : record && record.stage === "generating" ? "生成图片…" : "整理画面…";
		}
		async function sceneImagePurchaseConfirmation(record, askConfirm = askTavernConfirm) {
			if (!record || record.outcome !== "unconfirmed" || record.providerTask) return undefined;
			return (await askConfirm("上一次生图结果未确认，服务可能已经计费。仍要重新请求一张图片吗？这可能再次产生费用。")) ? record.requestId : false;
		}
		let sceneSettingsRead=null,sceneSettingsReadAt=0,sceneSettingsEvent=null;
        function readSceneImageSettingsCached(event){
            if(event && event!==sceneSettingsEvent){sceneSettingsEvent=event;sceneSettingsRead=null;}
            if(!sceneSettingsRead || Date.now()-sceneSettingsReadAt>1000){sceneSettingsReadAt=Date.now();sceneSettingsRead=rpc('getSceneImageSettings').catch(error=>{sceneSettingsRead=null;throw error;});}
            return sceneSettingsRead;
        }
        function useSceneImageRecord(sessionId, turn) {
            const live=useLiveTavernView(sessionId,'scene-images');
            const requestStatus=Boolean(live.view && (live.view.sceneImagesEnabled || live.view.sceneImagesPresent));
            React.useEffect(function(){const changed=function(){liveTavernView.invalidate(sessionId);};window.addEventListener('dsh-tavern-image-settings-changed',changed);return()=>window.removeEventListener('dsh-tavern-image-settings-changed',changed);},[sessionId]);
			const [state, setState] = React.useState(null);
			React.useEffect(function () {
				let active = true, timer, revision = 0, missingRetries = 0;
				setState(null);
				if (!sessionId || !turn || !requestStatus) return;
				async function refresh(event) {
					if (event && event.detail && event.detail.sessionId !== sessionId) return;
					const requested = ++revision;
					window.clearTimeout(timer);
					try {
						const result = await rpc("sceneImageStatus", { turn: turn }, sessionId);
						if (!active || requested !== revision) return;
						setState(result.illustration);
						if (result.illustration.reason === "target-unavailable") {
                            if (missingRetries++ < 5) timer = window.setTimeout(refresh, 1500);
                        } else {
                            missingRetries = 0;
                            if (result.illustration.status === "running") timer = window.setTimeout(refresh, 1500);
                        }
					} catch (e) {
						if (active && requested === revision) setState(function (previous) { return Object.assign({}, previous || { status: "unavailable", versions: [] }, { error: String(e.message || e) }); });
					}
				}
				void refresh();
				window.addEventListener("dsh-tavern-image-changed", refresh);
				window.addEventListener("dsh-tavern-image-settings-changed", refresh);
				window.addEventListener("focus", refresh);
				return function () { active = false; window.clearTimeout(timer); window.removeEventListener("dsh-tavern-image-changed", refresh); window.removeEventListener("dsh-tavern-image-settings-changed", refresh); window.removeEventListener("focus", refresh); };
			}, [sessionId, turn, requestStatus]);
			return state;
		}
		function SceneImageAction(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const [settings, setSettings] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			const [settingsError, setSettingsError] = React.useState("");
			const retrySettings = React.useRef(function () {});
			const requestRef = React.useRef(null);
			const state = useSceneImageRecord(props.sessionId, props.turn);
			React.useEffect(function () {
				let active = true, revision = 0;
				async function refresh(event) {
					const request = ++revision;
					try { const result = await readSceneImageSettingsCached(event); if (active && revision === request) { setSettings(result.settings); setSettingsError(""); } }
					catch (error) { if (active && revision === request) setSettingsError("生图设置读取失败：" + String(error && error.message || error)); }
				}
				retrySettings.current = refresh;
				void refresh();
				const timer = window.setInterval(refresh, 15000);
				window.addEventListener("dsh-tavern-image-settings-changed", refresh);
				window.addEventListener("focus", refresh);
				return function () { active = false; window.clearInterval(timer); window.removeEventListener("dsh-tavern-image-settings-changed", refresh); window.removeEventListener("focus", refresh); };
			}, []);
			async function generate() {
				const reusable = requestRef.current && !(state && requestRef.current.id === state.requestId && ["failed", "cancelled", "idle"].includes(state.status));
				const clickId = reusable && state && requestRef.current.key === state.key ? requestRef.current.id : sceneImageRequestId();
				recordImageInteraction(props.sessionId, props.turn, clickId, "click");
				if (!settings || !settings.enabled || !settings.ready || settings.migrationPending || !state || !state.key || busy || props.running || state.status === "running" || state.recovery === "save" || state.versions && state.versions.length) { recordImageInteraction(props.sessionId, props.turn, clickId, "blocked", "not-ready"); return; }
				const confirmNewRequestId = (await sceneImagePurchaseConfirmation(state, askConfirm));
				if (confirmNewRequestId === false) { recordImageInteraction(props.sessionId, props.turn, clickId, "cancelled", "confirmation"); return; }
				if (requestRef.current && requestRef.current.id === state.requestId && ["failed", "cancelled", "idle"].includes(state.status)) requestRef.current = null;
				setBusy(true); setError("");
				if (!requestRef.current || requestRef.current.key !== state.key) requestRef.current = { key: state.key, id: clickId };
				try { await rpc("generateSceneImage", { turn: props.turn, key: state.key, requestId: requestRef.current.id, confirmNewRequestId: confirmNewRequestId }, props.sessionId); requestRef.current = null; }
				catch (e) { setError(String(e.message || e)); }
				finally { setBusy(false); window.dispatchEvent(new CustomEvent("dsh-tavern-image-changed", { detail: { sessionId: props.sessionId } })); }
			}
			const settingsFailure = settingsError ? React.createElement("span", { role: "alert", className: "dsh-tavern-settings-error" }, settingsError, React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { retrySettings.current(); } }, "重试读取")) : null;
			if (!settings || settings.enabled !== true) return settingsFailure;
			const unavailable = settings.migrationPending ? "旧生图配置待迁移，请在设置中点击「保存并启用」。" : !settings.ready ? "生图配置未完成，请在设置中补全并保存。" : "";
			const working = state && state.status === "running";
			return React.createElement(React.Fragment, null,
				React.createElement("button", { type: "button", className: "dsh-tavern-choice-trigger", title: unavailable || (!props.turn ? "请先生成一段正文" : !state ? "正在读取生图状态…" : state.error || undefined), disabled: Boolean(unavailable) || !state || !state.key || props.running || busy || working || state.recovery === "save" || state.versions && state.versions.length > 0, onClick: generate }, busy ? "整理画面…" : working ? sceneImageStageLabel(state) : state && state.recovery === "save" ? "图片待保存" : state && state.outcome === "unconfirmed" ? state.providerTask ? "查询原任务" : "重新生图" : state && state.status === "failed" && !state.versions.length ? "重试生图" : "生图"),
				unavailable ? React.createElement("span", { role: "status", className: "dsh-tavern-settings-desc" }, unavailable) : null,
				settingsFailure,
				(error || state && state.error) ? React.createElement("span", { role: "alert", className: "dsh-tavern-settings-error" }, error || state.error) : null
			);
		}
		function SceneImageSettings() {
			const [form, setForm] = React.useState(null);
			const [dirty, setDirty] = React.useState(false);
			const [key, setKey] = React.useState("");
			const [busy, setBusy] = React.useState(false);
			const [notice, setNotice] = React.useState("");
			const [error, setError] = React.useState("");
			const [modelError, setModelError] = React.useState("");
			const [connection, setConnection] = React.useState(null);
			const [models, setModels] = React.useState([]);
			const [modelNotice, setModelNotice] = React.useState("");
			const [checking, setChecking] = React.useState("");
			// Follow the saved enable state until the user expands or closes the form.
			const [expanded, setExpanded] = React.useState(null);
			const opened = expanded === null ? Boolean(form && form.enabled) : expanded;
			React.useEffect(function () {
				let active = true;
				rpc("getSceneImageSettings").then(function (result) { if (active) setForm(result.settings); }, function (e) { if (active) setError("读取失败：" + String(e.message || e)); });
				return function () { active = false; };
			}, []);
			async function save(patch) {
				setBusy(true); setNotice(""); setError("");
				try {
					const channel = form.channels.find(function (item) { return item.id === form.provider; });
					const input = patch ? Object.assign({ provider: form.provider }, patch) : { provider: form.provider, style: form.style, apiKey: key };
					if (!patch) channel.fields.forEach(function (field) { input[field] = form[field]; });
					if (!patch && form.provider === "comfyui") input.workflow = form.workflow;
					let result = await rpc("saveSceneImageSettings", input); setForm(result.settings); setKey(""); setDirty(false);
					if (!patch && result.settings.ready && !result.settings.enabled) {
						result = await rpc("saveSceneImageSettings", { provider: result.settings.provider, enabled: true });
						setForm(result.settings);
					}
					setNotice(result.settings.enabled ? "已保存并启用" : "已保存，请补全配置后启用");
					window.dispatchEvent(new CustomEvent("dsh-tavern-image-settings-changed"));
					return true;
				}
				catch (e) { setNotice(""); setError("保存失败：" + String(e.message || e)); return false; }
				finally { setBusy(false); }
			}
			async function toggle(enabled) {
				if (enabled) {
					setExpanded(true); setNotice(""); setError("");
					if (form.ready && !dirty && form.provider === form.activeProvider) {
						if (!await save({ enabled: true })) setExpanded(false);
					}
					return;
				}
				setBusy(true); setNotice(""); setError("");
				try {
					// Disable the saved active channel, not a different unsaved preview.
					await rpc("saveSceneImageSettings", { enabled: false });
					setForm(function (current) { return Object.assign({}, current, { enabled: false }); });
					setExpanded(false); setNotice("已保存，场景生图已关闭");
					window.dispatchEvent(new CustomEvent("dsh-tavern-image-settings-changed"));
				} catch (e) { setError("保存失败：" + String(e.message || e)); }
				finally { setBusy(false); }
			}
			async function chooseChannel(provider) {
				setBusy(true); setNotice(""); setError("");
				setConnection(null); setModels([]); setModelNotice(""); setModelError("");
				try {
					const result = await rpc("getSceneImageSettings", { provider });
					setForm(result.settings); setKey(""); setDirty(true);
					setNotice("已读取此渠道配置；配置完成后点击保存并启用。未保存的修改不保留。");
				} catch (e) { setError(String(e.message || e)); }
				finally { setBusy(false); }
			}
			const selectedChannel = form && (form.channels || []).find(function (item) { return item.id === form.provider; });
			const modelOptions = Array.from(new Set((selectedChannel && selectedChannel.models || []).concat(models)));
			function resetConnection() { setConnection(null); setModels([]); setModelNotice(""); setModelError(""); }
			async function inspectConnection(listModels) {
				setBusy(true); setChecking(listModels ? "models" : "connection"); setNotice(""); setError(""); setModelError("");
				if (listModels) setModelNotice(""); else setConnection(null);
				try {
					const result = await rpc(listModels ? "listSceneImageModels" : "testSceneImageConnection", { provider: form.provider, baseURL: form.baseURL, authType: form.authType, username: form.username, apiKey: key });
					if (listModels) { setModels(result.models || []); setModelNotice(result.message); }
					else setConnection(result);
				} catch (e) {
					if (listModels) setModelError(String(e.message || e));
					else setConnection({ status: "failed", message: String(e.message || e) });
				} finally { setBusy(false); setChecking(""); }
			}
			async function importWorkflow(event) {
				const file = event.target.files && event.target.files[0];
				if (!file) return;
				setBusy(true); setNotice(""); setError("");
				try {
					if (file.size > 512000) throw new Error("工作流文件不能超过 500 KB");
					let workflow; try { workflow = JSON.parse(await file.text()); } catch (e) { throw new Error("工作流不是有效 JSON 文件"); }
					setForm(function (current) { return Object.assign({}, current, { workflow: workflow }); }); setDirty(true);
					setNotice("已选择工作流，保存后将校验；不会请求生图。请只导入可信维护者提供的文件。");
				} catch (e) { setError(String(e.message || e)); }
				finally { setBusy(false); event.target.value = ""; }
			}
			function channelField(field) {
				if (field === "username" && form.authType !== "basic") return null;
				const labels = { baseURL: "API 根地址", model: "生图模型名称", size: "图片尺寸／分辨率", aspectRatio: "画面比例", authType: "服务鉴权", username: "鉴权用户名", negativePrompt: "负面提示词（不希望出现的内容）", steps: "生成步数", guidance: "提示词引导强度（CFG）" };
				function change(event) { const value = event.target.value; setDirty(true); if (["baseURL", "authType", "username"].includes(field)) resetConnection(); if (field === "authType") setKey(""); setForm(function (current) { return Object.assign({}, current, { [field]: value }, field === "authType" ? { hasKey: false } : {}); }); }
				const control = field === "authType" ? React.createElement("select", { value: form[field], disabled: busy, onChange: change }, [ ["none", "无需鉴权"], ["basic", "用户名和密码"], ["bearer", "Bearer Token（反向代理）"] ].map(function (option) { return React.createElement("option", { key: option[0], value: option[0] }, option[1]); }))
					: field === "negativePrompt" ? React.createElement("textarea", { value: form[field] || "", rows: 3, maxLength: 4000, placeholder: "留空沿用默认；例如：模糊、水印、多余的手指", disabled: busy, onChange: change })
                    : React.createElement("input", { value: form[field] || "", type: ["steps", "guidance"].includes(field) ? "number" : "text", step: field === "guidance" ? "0.1" : "1", placeholder: ["steps", "guidance"].includes(field) ? "留空沿用默认" : undefined, disabled: busy, onChange: change });
				return React.createElement("label", { key: field }, labels[field] || field, control);
			}
			return React.createElement("div", { className: "dsh-tavern-settings-group" },
				React.createElement("label", { className: "dsh-tavern-settings-row" },
					React.createElement("span", { className: "dsh-tavern-settings-copy" },
						React.createElement("span", { className: "dsh-tavern-settings-title" }, "开启场景生图"),
						React.createElement("span", { className: "dsh-tavern-settings-desc" }, opened && form && !form.enabled ? "请完成下方配置并保存后启用，不会自动生成图片。" : "开启后可手动为剧情配图；关闭保留配置和已有图片。")),
					React.createElement("span", { className: "dsh-tavern-settings-switch" },
						React.createElement("input", { type: "checkbox", role: "switch", "aria-label": "开启场景生图", "aria-expanded": opened, checked: Boolean(form && form.enabled), disabled: !form || busy, onChange: function (event) { return toggle(event.target.checked); } }),
						React.createElement("span", { className: "dsh-tavern-settings-track", "aria-hidden": "true" }))),
				opened ? React.createElement("div", { className: "dsh-tavern-image-settings" },
					React.createElement("p", { className: "dsh-tavern-settings-intro" }, "配置并启用后，在输入框上方点「生图」。连接测试不生成图片；实际生图可能产生费用。"),
					form ? React.createElement("label", null, "提供商", React.createElement("select", { value: form.provider, disabled: busy, onChange: function (e) { return chooseChannel(e.target.value); } }, (form.channels || []).map(function (item) { return React.createElement("option", { key: item.id, value: item.id }, item.label); }))) : null,
					selectedChannel ? React.createElement("p", null, selectedChannel.hint) : null,
					form && form.migrationPending ? React.createElement("p", { role: "status" }, "检测到旧配置。保存后将迁入生图模块；旧密钥不会显示或发送到新地址。") : null,
					selectedChannel ? selectedChannel.fields.filter(function (field) { return ["baseURL", "authType", "username"].includes(field); }).map(channelField) : null,
					form && form.provider !== "dsh-image-gen" && !(["webui", "comfyui"].includes(form.provider) && form.authType === "none") ? React.createElement("label", null, (form.authType === "basic" ? "鉴权密码" : "API Key") + (form.hasKey ? "（已配置，留空保留；更换地址需重新填写）" : ""), React.createElement("input", { type: "password", autoComplete: "new-password", value: key, disabled: busy, onChange: function (e) { setKey(e.target.value); setDirty(true); resetConnection(); } })) : null,
					form && form.provider === "dsh-image-gen" ? React.createElement("div", null,
						React.createElement("p", { role: form.pluginError ? "alert" : "status", className: form.pluginError ? "dsh-tavern-settings-error" : "dsh-tavern-settings-desc" }, form.pluginError || (form.pluginReady ? "已读取插件配置：" + form.pluginProvider + " / " + form.model + " · " + form.aspectRatio + " · " + form.size + "。未验证 Key 或执行生图。" : "请先在 dsh-image-gen 插件设置中配置云端渠道和 Key。")),
						React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { return chooseChannel("dsh-image-gen"); } }, "刷新插件配置"))
						: React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: !form || busy || !form.baseURL, onClick: function () { return inspectConnection(false); } }, checking === "connection" ? "验证中…" : "测试连接与鉴权"),
					connection ? React.createElement("span", { role: connection.status === "failed" ? "alert" : "status", className: connection.status === "failed" ? "dsh-tavern-settings-error" : "dsh-tavern-settings-desc", "data-connection-status": connection.status }, connection.message) : null,
					connection && connection.httpStatus ? React.createElement("details", null,
						React.createElement("summary", null, "连接诊断"),
						React.createElement("p", null, "HTTP " + connection.httpStatus + " · 只读检查路径：" + (connection.probePath || "/") + "。未调用生图接口；根路径返回 404 不代表生图接口不可用。")) : null,
					selectedChannel && form.provider !== "dsh-image-gen" && selectedChannel.fields.includes("model") ? React.createElement("div", null,
						React.createElement("label", null, "生图模型", React.createElement("input", { list: "dsh-tavern-image-models", value: form.model || "", placeholder: "选择或输入模型名称", disabled: busy, onChange: function (e) { const value = e.target.value; setDirty(true); setForm(function (current) { return Object.assign({}, current, { model: value }); }); } })),
						React.createElement("datalist", { id: "dsh-tavern-image-models" }, modelOptions.map(function (model) { return React.createElement("option", { key: model, value: model }, model); })),
						selectedChannel.canListModels ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || !form.baseURL, onClick: function () { return inspectConnection(true); } }, checking === "models" ? "获取中…" : "获取模型列表") : React.createElement("p", null, "此渠道使用预设或手动填写模型；连接测试不验证模型。"),
						modelNotice ? React.createElement("span", { role: "status" }, modelNotice) : null,
						modelError ? React.createElement("span", { role: "alert", className: "dsh-tavern-settings-error" }, modelError) : null) : null,
					form && form.provider === "comfyui" ? React.createElement("div", null,
						React.createElement("p", null, form.workflow ? "工作流：" + (form.workflow.name || "已选择，待保存校验") : "尚未导入工作流"),
						React.createElement("label", null, "导入工作流", React.createElement("input", { type: "file", accept: ".json,application/json", disabled: busy, onChange: importWorkflow }))) : null,
					form ? React.createElement("details", null,
					React.createElement("summary", null, "绘图选项（风格、尺寸）"),
					selectedChannel && form.provider !== "dsh-image-gen" ? selectedChannel.fields.filter(function (field) { return ["size", "aspectRatio"].includes(field); }).map(channelField) : null,
                    selectedChannel && selectedChannel.fields.some(function (field) { return ["negativePrompt", "steps", "guidance"].includes(field); }) ? React.createElement("details", { open: true },
                        React.createElement("summary", null, "高级绘图设置（负面提示词、步数）"),
                        React.createElement("p", null, "选填，留空沿用默认。步数越高通常越慢，也可能增加费用；不保证画质更好。保存后用于下一次生图和重画。"),
                        form.provider === "comfyui" ? React.createElement("p", null, "显示已映射的参数；更换工作流后，未映射的旧设置需清空。没有选项时请先保存新工作流，或请维护者补充映射。") : null,
                        selectedChannel.fields.filter(function (field) { return ["negativePrompt", "steps", "guidance"].includes(field) && (form.provider !== "comfyui" || form[field] || form.workflow && form.workflow.bindings && form.workflow.bindings[field === "negativePrompt" ? "negative" : field] && form.workflow.bindings[field === "negativePrompt" ? "negative" : field].length); }).map(channelField)) : null,
					form ? React.createElement("label", null, "风格预设", React.createElement("select", { value: form.style.preset, disabled: busy, onChange: function (e) { const value = e.target.value; setDirty(true); setForm(function (current) { return Object.assign({}, current, { style: Object.assign({}, current.style, { preset: value }) }); }); } }, (form.stylePresets || []).map(function (preset) { return React.createElement("option", { key: preset.id, value: preset.id }, preset.label); }))) : null,
					form ? React.createElement("label", null, "补充描述／标签（选填）", React.createElement("textarea", { value: form.style.custom, rows: 2, maxLength: 2000, placeholder: "例如：低饱和、柔和光线、胶片质感", disabled: busy, onChange: function (e) { const value = e.target.value; setDirty(true); setForm(function (current) { return Object.assign({}, current, { style: Object.assign({}, current.style, { custom: value }) }); }); } })) : null) : null,
					React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: !form || busy, onClick: function () { return save(); } }, busy && !checking ? "保存中…" : form && form.enabled ? "保存生图设置" : "保存并启用")
				) : null,
				error ? React.createElement("div", { role: "alert", className: "dsh-tavern-settings-error" }, error) : null,
				notice ? React.createElement("div", { role: "status", className: "dsh-tavern-settings-desc" }, notice) : null
			);
		}
        function ContextCompactionSettings() {
            const [policy, setPolicy] = React.useState(null), [notice, setNotice] = React.useState(""), [error, setError] = React.useState(""), [busy, setBusy] = React.useState(false);
            React.useEffect(function () { let active = true; rpc("getTavernSettings").then(function (result) { if (active) setPolicy(result.settings.contextCompaction || { mode: "manual", rounds: 20, percent: 80 }); }, function (error) { if (active) setError(String(error.message || error)); }); return function () { active = false; }; }, []);
            async function save() {
                setBusy(true); setNotice(""); setError("");
                try { const result = await rpc("updateTavernSettings", { patch: { contextCompaction: { mode: policy.mode, rounds: Number(policy.rounds), percent: Number(policy.percent), ...(policy.retainRounds === undefined ? {} : { retainRounds: policy.retainRounds }) } } }); setPolicy(result.settings.contextCompaction); setNotice("已保存，下一个安全边界生效"); }
                catch (error) { setError(String(error.message || error)); } finally { setBusy(false); }
            }
            return React.createElement("div", { className: "dsh-tavern-settings-group dsh-tavern-compaction-settings" },
                React.createElement("h3", { className: "dsh-tavern-settings-title" }, "上下文压缩"),
                React.createElement("p", { className: "dsh-tavern-settings-desc" }, "所有游戏 · 点击“保存压缩设置”后，在下一个安全边界生效。默认手动；自动模式在剧情后台结算后联合压缩前后台，再继续下一轮，不删除原始剧情记录。"),
                policy ? React.createElement("label", { className: "dsh-tavern-compaction-field" }, "压缩模式", React.createElement("select", { className: "dsh-tavern-settings-select", value: policy.mode, disabled: busy, onChange: function (e) { setPolicy(Object.assign({}, policy, { mode: e.target.value })); } }, [["manual", "手动压缩（默认）"], ["rounds", "每 N 轮自动压缩"], ["percent", "上下文达到 X% 自动压缩"]].map(function (item) { return React.createElement("option", { key: item[0], value: item[0] }, item[1]); }))) : null,
                policy && policy.mode !== "manual" ? React.createElement("label", { className: "dsh-tavern-compaction-field" }, policy.mode === "rounds" ? "剧情轮数（1–1000）" : "上下文占用百分比（10–95，估算）", React.createElement("input", { className: "dsh-tavern-settings-select", type: "number", min: policy.mode === "rounds" ? 1 : 10, max: policy.mode === "rounds" ? 1000 : 95, step: 1, value: policy[policy.mode], disabled: busy, onChange: function (e) { setPolicy(Object.assign({}, policy, { [policy.mode]: e.target.value })); } })) : null,
                policy ? React.createElement("label", { className: "dsh-tavern-compaction-field" }, "压缩后保留最近剧情原文轮数（0–100）", React.createElement("input", { className: "dsh-tavern-settings-select", type: "number", min: 0, max: 100, step: 1, value: policy.retainRounds === undefined ? 10 : policy.retainRounds, disabled: busy, onChange: function (e) { setPolicy(Object.assign({}, policy, { retainRounds: Number(e.target.value) })); } })) : null,
                React.createElement("p", { className: "dsh-tavern-settings-desc" }, "默认保留最近 10 轮原文，0 表示不保留；实际保留受模型窗口保护限制。重写同一轮、工具调用和生图不计轮数。模型窗口未知时百分比模式会提示；可改用轮数模式。"),
                React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || !policy, onClick: save }, busy ? "保存中…" : "保存压缩设置"),
                error ? React.createElement("p", { role: "alert", className: "dsh-tavern-settings-error" }, error) : null,
                notice ? React.createElement("p", { role: "status", className: "dsh-tavern-settings-desc" }, notice) : null);
        }
		const EMPTY_PROJECTION_FACE = Object.freeze({ subscribe: function () { return function () {}; }, getSnapshot: function () { return null; } });

		function backgroundModelLabel(selection, catalog) {
			if (!selection || !selection.provider || !selection.model) return "";
			const groups = Array.isArray(catalog) ? catalog : [];
			const group = groups.find(function (item) { return item && item.provider === selection.provider; });
			const model = group && Array.isArray(group.models) ? group.models.find(function (item) { return item && item.id === selection.model; }) : null;
			return (group && (group.providerName || group.provider) || selection.provider) + ": " + (model && (model.name || model.id) || selection.model);
		}

		function TavernBackgroundModelLabel(props) {
			const sessionId = String(props.sessionId || "");
			const binding = sessionId && props.sessions ? props.sessions.binding(sessionId) : null;
			const subagentFace = binding ? binding.session.projections.faceOf("subagent") : EMPTY_PROJECTION_FACE;
			const modelFace = binding ? binding.session.projections.faceOf("modelSelection") : EMPTY_PROJECTION_FACE;
			const subscribeIdentity = React.useCallback(function (listener) { return subagentFace.subscribe(listener); }, [subagentFace]);
			const subscribeModel = React.useCallback(function (listener) { return modelFace.subscribe(listener); }, [modelFace]);
			const identity = React.useSyncExternalStore(
				subscribeIdentity,
				function () { return subagentFace.getSnapshot(); },
				function () { return subagentFace.getSnapshot(); }
			);
			const modelState = React.useSyncExternalStore(
				subscribeModel,
				function () { return modelFace.getSnapshot(); },
				function () { return modelFace.getSnapshot(); }
			);
			const [catalog, setCatalog] = React.useState([]);
			const isTavernBackground = Boolean(props.sessions && props.sessions.subagentAddress(sessionId)) && identity && identity.label === "酒馆后台 Agent";
			React.useEffect(function () {
				let active = true;
				if (!isTavernBackground) return function () { active = false; };
				rpc("getTavernSettings").then(function (result) {
					if (active) setCatalog(Array.isArray(result.modelCatalog) ? result.modelCatalog : []);
				}, function () {});
				return function () { active = false; };
			}, [isTavernBackground]);
			if (!isTavernBackground) return null;
			const selection = modelState && (modelState.next || modelState.lastUsed);
			const label = backgroundModelLabel(selection, catalog);
			if (!label) return null;
			return React.createElement("div", {
				className: "dsh-tavern-background-model",
				title: label + "（本局后台模型，可在「本局模型与功能」中更改，下一次后台任务生效）",
				"aria-label": "后台模型：" + label
			}, React.createElement("span", null, label));
		}

        // @include modules/story-alignment-settings.js

		function TavernRecoverySettings() {
			const h = React.createElement;
			const [state, setState] = React.useState({ busy: false, report: null, error: "" });
			async function acknowledge(row) {
				setState(current=>({...current,busy:true,error:""}));
				try { await rpc("acknowledgeRuntimeRecovery",{chatId:row.chatId,expectedRevision:row.manualReview.revision});window.dispatchEvent(new CustomEvent("dsh-tavern-data-changed"));await run(false,row.chatId); }
				catch(error){setState(current=>({...current,busy:false,error:String(error.message||error)}));}
			}
			async function run(repair, chatId) {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "" }); });
				try {
					const report = await rpc("doctorTavern", { repair: repair, ...(chatId ? { chatId: chatId } : {}) });
					setState(function (current) { return { busy: false, report: chatId && current.report ? Object.assign({}, report, { results: current.report.results.map(function (row) { return report.results.find(function (next) { return next.chatId === row.chatId; }) || row; }) }) : report, error: "" }; });
					window.dispatchEvent(new CustomEvent("dsh-tavern-data-changed"));
				} catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			const labels = { healthy: "正常", repairable: "可恢复", recovered: "已恢复", busy: "正在运行，已跳过", unknown: "信息不足", blocked: "需人工检查", partial: "仍有未恢复项", missing: "对话不存在", unreadable: "存档不可读取" };
			return h("div", { className: "dsh-tavern-settings-group" },
				h("h3", null, "状态恢复"),
                h(TavernStoryAlignmentSettings),
				h("p", { className: "dsh-tavern-settings-desc" }, "检查意外关闭后残留的任务状态。修复前验证备份，正在运行的任务会跳过。"),
				h("button", { className: "dsh-tavern-btn", type: "button", disabled: state.busy, onClick: function () { return run(false); } }, "检查状态"),
				h("button", { className: "dsh-tavern-btn", type: "button", disabled: state.busy || !state.report || !state.report.results.some(function (row) { return row.status === "repairable"; }), onClick: function () { return run(true); } }, "修复可恢复项"),
				state.report ? h("ul", null, state.report.results.length ? state.report.results.map(function (row) { return h("li", { key: row.chatId }, (row.title || row.chatId) + "：" + (labels[row.status] || row.status) + (row.error ? "；" + row.error : ""), row.status === "repairable" ? h("button", { className: "dsh-tavern-btn", type: "button", disabled: state.busy, onClick: function () { return run(true, row.chatId); } }, "修复此对话") : null,
                  row.manualReview?h("div",null,h("p",null,"核对当前剧情无误后可清除这条未知标记。此操作保留当前剧情，旧副本进入最近三份恢复状态的保留策略。"),h("button",{className:"dsh-tavern-btn",type:"button",disabled:state.busy,onClick:()=>acknowledge(row)},"已人工核对，保留当前剧情")):null); }) : h("li", null, "暂无对话需要检查")) : null,
				state.error ? h("p", { role: "alert", className: "dsh-tavern-settings-error" }, state.error) : null);
		}

		function useCandidatePreferences(onError, initialMode = "after-fill", readAttempt = 0) {
            const [mode, setMode] = React.useState(initialMode);
            const reportError = React.useRef(onError);
            reportError.current = onError;
            React.useEffect(function () {
                let active = true;
                let changed = false;
                function update(event) { changed = true; setMode(event.detail); reportError.current?.(""); }
                window.addEventListener("dsh-tavern-candidate-preferences", update);
                rpc("getCandidatePreferences").then(result => {
                    if (active && !changed) { setMode(result.candidateDismissMode); reportError.current?.(""); }
                }, error => { if (active && !changed) reportError.current?.("读取失败：" + String(error.message || error)); });
                return () => { active = false; window.removeEventListener("dsh-tavern-candidate-preferences", update); };
            }, [readAttempt]);
            return mode;
        }

        // Upstream 33c399df + b22f073b: hide context injections and reasoning in the chat flow.
        // Presentation only (a class on <html>); hidden by default, also before the setting loads.
        function createTavernDisplayPreferences({ call, root, win }) {
            let value = null, revision = 0, readError = "";
            const listeners = new Set();
            const key = "dsh-tavern:display-preferences-changed";
            function apply(hidden) {
                readError = "";
                value = hidden === true;
                root().classList.toggle("dsh-tavern-hide-process", value);
                listeners.forEach(listener => listener());
            }
            async function refresh() {
                const request = ++revision;
                try { const result = await call("getDisplayPreferences"); if (request === revision) apply(result.hideContextAndReasoning); }
                catch (error) { if (request === revision) { readError = "读取失败：" + String(error.message || error); listeners.forEach(listener => listener()); } }
            }
            return {
                subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
                snapshot: () => value,
                errorSnapshot: () => readError,
                refresh,
                async save(hidden) {
                    ++revision;
                    const result = await call("updateTavernSettings", { patch: { hideContextAndReasoning: hidden } });
                    ++revision; apply(result.settings.hideContextAndReasoning);
                    try { win().localStorage.setItem(key, String(Date.now())); } catch (_) {}
                },
                start() {
                    if (value === null) root().classList.add("dsh-tavern-hide-process");
                    refresh();
                    const onStorage = event => { if (event.key === key) refresh(); };
                    win().addEventListener("focus", refresh);
                    win().addEventListener("storage", onStorage);
                    return () => { ++revision; win().removeEventListener("focus", refresh); win().removeEventListener("storage", onStorage); root().classList.remove("dsh-tavern-hide-process"); };
                }
            };
        }
        const displayPreferences = createTavernDisplayPreferences({ call: rpc, root: () => document.documentElement, win: () => window });
        function DisplayPreferencesSettings() {
            const hidden = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
            const readError = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.errorSnapshot, displayPreferences.errorSnapshot);
            const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState(""), [error, setError] = React.useState("");
            async function save(value) {
                setBusy(true); setNotice(""); setError("");
                try { await displayPreferences.save(value); setNotice("已保存，对所有对话立即生效"); }
                catch (error) { setError("保存失败：" + String(error.message || error)); }
                finally { setBusy(false); }
            }
            const h = React.createElement;
            return h("section", { className: "dsh-tavern-settings-group" },
                h("label", { className: "dsh-tavern-settings-row" },
                    h("span", { className: "dsh-tavern-settings-copy" }, h("span", { className: "dsh-tavern-settings-title" }, "隐藏上下文注入和思考过程"),
                        h("span", { className: "dsh-tavern-settings-desc" }, "所有对话 · 自动保存。默认隐藏上下文注入、已思考和思考过程。仅影响显示，正文、模型请求和存档内容不变。")),
                    h("span", { className: "dsh-tavern-settings-switch" }, h("input", { type: "checkbox", role: "switch", "aria-label": "隐藏上下文注入和思考过程", checked: hidden === true, disabled: hidden === null || busy, onChange: event => save(event.target.checked) }), h("span", { className: "dsh-tavern-settings-track", "aria-hidden": "true" }))),
                readError ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, readError, h("button", { type: "button", className: "dsh-tavern-btn", onClick: () => displayPreferences.refresh() }, "重试读取")) : null,
                error ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, error) : null,
                notice ? h("p", { className: "dsh-tavern-settings-desc", role: "status" }, notice) : null);
        }

        function CandidatePreferencesSettings() {
            const [readError, setReadError] = React.useState(""), [readAttempt, setReadAttempt] = React.useState(0);
            const mode = useCandidatePreferences(setReadError, null, readAttempt);
            const [busy, setBusy] = React.useState(false);
            const [notice, setNotice] = React.useState(""), [error, setError] = React.useState("");
            async function save(value) {
                if (busy) return;
                setBusy(true); setNotice(""); setError("");
                try {
                    const result = await rpc("updateTavernSettings", { patch: { candidateDismissMode: value } });
                    window.dispatchEvent(new CustomEvent("dsh-tavern-candidate-preferences", { detail: result.settings.candidateDismissMode }));
                    setNotice("已保存，对所有游戏生效");
                } catch (error) { setError("保存失败：" + String(error.message || error)); }
                finally { setBusy(false); }
            }
            const h = React.createElement;
            return h("section", { className: "dsh-tavern-settings-group" },
                h("label", { className: "dsh-tavern-settings-row" },
                    h("span", { className: "dsh-tavern-settings-copy" },
                        h("strong", null, "候选项"),
                        h("p", { className: "dsh-tavern-settings-desc" }, "所有游戏 · 自动保存。设置候选项的隐藏时机。")),
                    h("select", { className: "dsh-tavern-settings-select", "aria-label": "候选项收起时机", value: mode || "", disabled: busy || mode === null, onChange: event => save(event.target.value) },
                        mode === null ? h("option", { value: "" }, readError ? "尚未读取设置" : "正在读取…") : null,
                        h("option", { value: "after-fill" }, "选择一项后即隐藏"),
                        h("option", { value: "after-send" }, "可选择多项发送后才隐藏"))),
                readError ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, readError, h("button", { type: "button", className: "dsh-tavern-btn", onClick: () => setReadAttempt(value => value + 1) }, "重试读取")) : null,
                error ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, error) : null,
                notice ? h("div", { className: "dsh-tavern-settings-row", role: "status" },
                    h("span", { className: "dsh-tavern-settings-desc" }, notice)) : null);
        }

        // Play mode recalls at most this many keyword entries per turn; compatibility mode keeps
        // SillyTavern's own world-info budget.
        function WorldBookRecallSettings() {
            const [state, setState] = React.useState({ value: 3, saved: 3, loading: true, busy: false, error: "", notice: "" });
            const saving = React.useRef(false);
            const [readAttempt, setReadAttempt] = React.useState(0);
            React.useEffect(function () {
                let active = true;
                rpc("getTavernSettings").then(result => {
                    const value = Number(result && result.settings && result.settings.worldBookRecallLimit) || 3;
                    if (active) setState(current => ({ ...current, value, saved: value, loading: false, error: "" }));
                }, error => { if(active)setState(current=>({...current,loading:false,error:"读取失败："+String(error.message||error)})); });
                return () => { active = false; };
            }, [readAttempt]);
            async function save(value) {
                const limit = Math.round(Number(value));
                if (saving.current || state.loading) return;
                if (!Number.isInteger(limit) || limit < 1 || limit > 10) { setState(current => ({ ...current, notice: "", error: "请输入 1–10 的条目上限，修改尚未保存。" })); return; }
                if (limit === state.saved) { setState(current => ({ ...current, value: current.saved, error: "", notice: "" })); return; }
                saving.current = true;
                setState(current => ({ ...current, busy: true, error: "", notice: "" }));
                try {
                    const result = await rpc("updateTavernSettings", { patch: { worldBookRecallLimit: limit } });
                    const saved = Number(result.settings.worldBookRecallLimit) || limit;
                    setState(current => ({ ...current, value: String(current.value) === String(value) ? saved : current.value, saved, busy: false, error: "", notice: "已保存，下一轮起对所有游戏生效" }));
                } catch (error) { setState(current => ({ ...current, busy: false, notice: "", error: "保存失败：" + String(error.message || error) })); }
                finally { saving.current = false; }
            }
            const h = React.createElement;
            return h("section", { className: "dsh-tavern-settings-group" },
                h("label", { className: "dsh-tavern-settings-row" },
                    h("span", { className: "dsh-tavern-settings-copy" },
                        h("strong", null, "世界书自动召回"),
                        h("p", { className: "dsh-tavern-settings-desc" }, "所有游戏下一轮 · 离开输入框或按 Enter 保存。游玩模式每轮按关键词最多召回的世界书条目数（1–10，默认 3）。常驻条目不计入；兼容模式仍按 SillyTavern 自己的预算。")),
                    h("input", { type: "number", min: 1, max: 10, step: 1, className: "dsh-tavern-settings-select", "aria-label": "每轮自动召回的世界书条目上限", value: state.value, disabled: state.loading || state.busy || state.error.startsWith("读取失败："),
                        onChange: event => setState(current => ({ ...current, value: event.target.value })), onBlur: event => save(event.target.value),
                        onKeyDown: event => { if (event.key === "Enter" && !event.nativeEvent?.isComposing) event.currentTarget.blur(); } })),
                state.error ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, state.error,
                    state.error.startsWith("读取失败：") ? h("button", { type: "button", className: "dsh-tavern-btn", onClick: () => { setState(current => ({ ...current, loading: true, error: "" })); setReadAttempt(value => value + 1); } }, "重试读取") : h("button", { type: "button", className: "dsh-tavern-btn", disabled: state.busy, onClick: () => save(state.value) }, "重试保存")) : null,
                state.notice ? h("div", { className: "dsh-tavern-settings-row", role: "status" },
                    h("span", { className: "dsh-tavern-settings-desc" }, state.notice)) : null);
        }

        function TavernCapacitySettings() {
            const h = React.createElement;
            const [state,setState]=React.useState({loading:true,busy:false,error:'',value:null});
            async function reload(){try{const value=await rpc('getCapacitySettings');setState({loading:false,busy:false,error:'',value});}catch(error){setState(current=>({...current,loading:false,busy:false,error:error.message}));}}
            React.useEffect(()=>{void reload();},[]);
            const groups={files:'脚本文件',images:'脚本图片',sql:'SQL 单任务',prompts:'每局提示词',audio:'每局音频',storage:'缓存与历史',process:'服务与请求'};
            const names={ownerCount:'每脚本数量',ownerBytes:'每脚本容量',totalCount:'总数量',totalBytes:'总容量',timeoutMs:'执行时间',maxInputBytes:'输入容量',maxOutputBytes:'结果容量',maxCellBytes:'单元格容量',maxRows:'行数',maxSqlBytes:'SQL 文本容量',sqliteHeapBytes:'SQLite 内存',maxPages:'SQLite 页数',jsHeapMiB:'SQL 子进程内存',count:'数量',contentBytes:'单条容量',itemBytes:'单项容量',historyBytes:'脚本历史',remoteBytes:'远程资源缓存',diagnosticBytes:'诊断日志总量',nodeHeapMiB:'服务堆上限',rpcBytes:'脚本与导入请求'};
            const unit=key=>key==='timeoutMs'?{scale:1000,label:'秒'}:/Bytes$/.test(key)?{scale:1024**2,label:'MiB'}:/MiB$/.test(key)?{scale:1,label:'MiB'}:{scale:1,label:''};
            const mib=value=>(Number(value||0)/1024**2).toFixed(2)+' MiB';
            async function save(){setState(current=>({...current,busy:true,error:''}));try{await rpc('saveCapacitySettings',{settings:state.value.configured});await reload();}catch(error){setState(current=>({...current,busy:false,error:error.message}));}}
            const value=state.value,usage=value?.usage;
            return h('details',{className:'dsh-tavern-settings-group'},h('summary',null,'容量与执行上限'),
                h('p',{className:'dsh-tavern-settings-desc'},'上限不会预先占用空间。保存后在下次重启生效；降低文件或图片额度不会删除已有资料。音频、提示词用量显示占用最多的一局；文件和图片分别使用总额度。SQL 同时执行 2 项。'),
                state.loading?h('p',null,'正在读取用量…'):null,
                usage?h('p',null,'当前用量：文件 '+mib(usage.files.bytes)+' / '+usage.files.count+' 项；图片 '+mib(usage.images.bytes)+' / '+usage.images.count+' 项；脚本历史 '+mib(usage.historyBytes)+'；远程缓存 '+mib(usage.remoteBytes)+'；诊断 '+mib(usage.diagnosticBytes)+'；单局音频最高 '+mib(usage.audioBytes)+'；单局提示词最高 '+mib(usage.promptBytes)+' / '+usage.promptCount+' 条；当前服务堆 '+mib(usage.nodeHeapBytes)):null,
                value?Object.entries(groups).map(([group,title])=>h('details',{key:group},h('summary',null,title),Object.entries(value.configured[group]).map(([key,number])=>{const u=unit(key);return h('label',{key,className:'dsh-tavern-settings-row'},h('span',{className:'dsh-tavern-settings-copy'},names[key]||key,h('small',{style:{display:'block'}},'当前上限：'+(value.active[group][key]/u.scale)+' '+u.label)),h('input',{type:'number',step:'any',min:1/u.scale,value:number/u.scale,disabled:state.busy,'aria-label':title+' '+(names[key]||key),onChange:event=>{const amount=Math.round(Number(event.target.value)*u.scale);setState(current=>({...current,value:{...current.value,configured:{...current.value.configured,[group]:{...current.value.configured[group],[key]:amount}}}}));}}),h('span',null,u.label));}))):null,
                value?.restartRequired?h('p',{role:'status'},'已保存，重启后生效。'):null,
                state.error?h('p',{role:'alert'},state.error):null,
                h('button',{type:'button',className:'dsh-tavern-btn',disabled:state.loading||state.busy,onClick:save},'保存上限'),
                h('button',{type:'button',className:'dsh-tavern-btn',disabled:state.busy,onClick:reload},'刷新用量'));
        }
        // @include modules/background-generation-settings.js
		function TavernSettingsSection() {
            const h=React.createElement;
            const [group,setGroup]=React.useState('play'), id=React.useId();
            const [defaultPlayerName,setDefaultPlayerName]=React.useState('');
            const [nameNotice,setNameNotice]=React.useState(''),[nameError,setNameError]=React.useState('');
            const [state,setState]=React.useState({loading:true,loaded:false,busy:false,webSearchEnabled:false,backgroundModel:null,backgroundTasks:{posture:true,characterDesign:false,variables:true,ledger:false},modelCatalog:[],sceneImages:false,error:'',errorPhase:'',notice:''});
            const alive=React.useRef(false),retry=React.useRef(null);
            async function readSettings() {
                setState(c=>({...c,loading:true,error:'',notice:''}));
                try {
                    const result=await rpc('getTavernSettings');
                    if(alive.current)setState(c=>({...c,loading:false,loaded:true,webSearchEnabled:Boolean(result.settings?.defaultWebSearchEnabled),backgroundModel:result.settings?.defaultBackgroundModel||null,backgroundTasks:result.settings?.defaultBackgroundTasks||c.backgroundTasks,modelCatalog:result.modelCatalog||[],sceneImages:Boolean(result.releaseCapabilities?.sceneImages),error:''}));
                } catch(error) { if(alive.current)setState(c=>({...c,loading:false,errorPhase:'读取',error:String(error.message||error)})); }
            }
            React.useEffect(()=>{alive.current=true;try{setDefaultPlayerName(String(localStorage.getItem('dsh-tavern-player-name')||'').trim())}catch(error){setNameError('读取失败：'+error.message)}readSettings();return()=>{alive.current=false}},[]);
            function saveDefaultPlayerName(value) {
                const name=String(value||'').trim(); if(name===defaultPlayerName&&!nameError)return;
                setNameError('');setNameNotice('');
                try {
                    if(name==='')localStorage.removeItem('dsh-tavern-player-name');else localStorage.setItem('dsh-tavern-player-name',name);
                    setDefaultPlayerName(name);setNameNotice('玩家称呼已保存到当前浏览器，仅作为新局默认。');
                    window.dispatchEvent(new CustomEvent('dsh-tavern-settings-changed'));notifyTavernDataChanged(['settings'],'settings');
                } catch(error) {setNameError('保存失败：'+error.message);}
            }
            async function save(patch,draft,label) {
                retry.current=()=>save(patch,draft,label);
                setState(c=>({...c,...draft,busy:true,error:'',notice:''}));
                try {
                    const result=await rpc('updateTavernSettings',{patch});
                    if(alive.current)setState(c=>({...c,busy:false,webSearchEnabled:Boolean(result.settings.defaultWebSearchEnabled),backgroundModel:result.settings.defaultBackgroundModel||null,backgroundTasks:result.settings.defaultBackgroundTasks,notice:label+'已保存。生效范围见对应说明。'}));
                    retry.current=null;
                    window.dispatchEvent(new CustomEvent('dsh-tavern-settings-changed'));notifyTavernDataChanged(['settings'],'settings');
                } catch(error) {if(alive.current)setState(c=>({...c,busy:false,errorPhase:'保存',error:String(error.message||error)}));}
            }
            function setWebSearchEnabled(enabled){return save({defaultWebSearchEnabled:enabled},{webSearchEnabled:enabled},'联网搜索');}
            function setBackgroundTask(name,enabled){return save({defaultBackgroundTasks:{[name]:enabled}},{backgroundTasks:{...state.backgroundTasks,[name]:enabled}},'后台结算默认值');}
            function setBackgroundModel(value){const backgroundModel=value===''?null:JSON.parse(value);return save({defaultBackgroundModel:backgroundModel},{backgroundModel},'后台模型');}
            const groups=[['play','游玩与模型'],['writing','写作技能'],['display','显示与候选'],['context','世界书与上下文'],['storage','存储与恢复'],['advanced','高级与诊断']];
            function panel(key,...children){return h('section',{key,id:id+'-'+key,hidden:group!==key,'aria-labelledby':id+'-'+key+'-nav',className:'dsh-tavern-settings-panel'},...children);}
            const backgroundModel=React.createElement("label", { className: "dsh-tavern-settings-row dsh-tavern-settings-model-row" },
						React.createElement("span", { className: "dsh-tavern-settings-copy" },
							React.createElement("span", { className: "dsh-tavern-settings-title" }, "后台模型"),
							React.createElement("span", { className: "dsh-tavern-settings-desc" }, "修改后对新局和已有游戏的下一次后台任务生效，正在运行的任务不变。清空则随正文模型及推理强度切换；本局可单独选择，直到下一次全局修改。")
						),
						React.createElement("select", { className: "dsh-tavern-settings-select", value: state.backgroundModel ? JSON.stringify({ provider: state.backgroundModel.provider, model: state.backgroundModel.model }) : "", disabled: state.loading || !state.loaded || state.busy, onChange: function (event) { void setBackgroundModel(event.target.value); }, "aria-label": "后台模型", "aria-describedby": state.error?id+"-settings-error":undefined },
							React.createElement("option", { value: "" }, "跟随正文（随切换生效）"),
							state.modelCatalog.flatMap(function (group) { return (group.models || []).map(function (model) {
								const value = JSON.stringify({ provider: group.provider, model: model.id });
								return React.createElement("option", { key: group.provider + ":" + model.id, value: value }, (group.providerName || group.provider) + " · " + (model.name || model.id));
							}); })
						)
					);
            return h('div',{className:'dsh-tavern-settings-section'},
                h('p',{className:'dsh-tavern-settings-intro'},'每项设置都标明生效范围。自动保存项离开输入框即保存；需要点击保存的表单切换分类后保留草稿。'),
                h('nav',{'aria-label':'酒馆设置分类',className:'dsh-tavern-settings-nav'},groups.map(([key,title])=>h('button',{key,id:id+'-'+key+'-nav',type:'button','data-settings-nav':true,'aria-controls':id+'-'+key,'aria-current':group===key?'true':undefined,onClick:()=>setGroup(key)},title))),
                panel('play',
                    h('h3',null,'模型与生成'),h('p',{className:'dsh-tavern-settings-scope'},'模型选择自动保存 · 正文和后台模型用于所有游戏的下一次对应任务；创作模型仅作新对话默认。'),
                    h(TavernDefaultForegroundModel,{background:backgroundModel}),
                    h('label',{className:'dsh-tavern-settings-row'},h('span',{className:'dsh-tavern-settings-copy'},h('span',{className:'dsh-tavern-settings-title'},'默认玩家称呼'),h('span',{className:'dsh-tavern-settings-desc'},'当前浏览器 · 仅新局默认。留空使用“你”；离开输入框或按 Enter 保存。已有游戏在对话顶栏修改。')),h('input',{key:defaultPlayerName,className:'dsh-tavern-settings-text',defaultValue:defaultPlayerName,maxLength:80,placeholder:'你','aria-label':'默认玩家称呼','aria-describedby':nameError?id+'-name-error':undefined,onBlur:e=>saveDefaultPlayerName(e.target.value),onKeyDown:e=>{if(e.key==='Enter'&&!e.nativeEvent?.isComposing){e.preventDefault();e.currentTarget.blur()}}})),
                    nameError?h('p',{id:id+'-name-error',role:'alert',className:'dsh-tavern-settings-error'},nameError):null,nameNotice?h('p',{role:'status'},nameNotice):null,
                    h('fieldset',{disabled:state.loading||!state.loaded||state.busy,className:'dsh-tavern-settings-fields'},
                        h('legend',null,'新局默认功能'),h('p',{className:'dsh-tavern-settings-scope'},'仅新局默认 · 开关自动保存；已有游戏在“本局设置”单独调整。变更可能使相关提示词缓存失效。'),
                        h('label',{className:'dsh-tavern-settings-row'},h('span',{className:'dsh-tavern-settings-copy'},h('span',{className:'dsh-tavern-settings-title'},'联网搜索'),h('span',{className:'dsh-tavern-settings-desc'},'允许新局在需要时联网查找资料。')),h('span',{className:'dsh-tavern-settings-switch'},h('input',{type:'checkbox',role:'switch','aria-label':'开启联网搜索','aria-describedby':state.error?id+'-settings-error':undefined,checked:state.webSearchEnabled,onChange:e=>setWebSearchEnabled(e.target.checked)}),h('span',{className:'dsh-tavern-settings-track','aria-hidden':'true'}))),
                        [["ledger", "自动台账", "在当前后台结算内整理已发生的物品、人物和地点变化，会增加上下文与工具调用。未设置时默认关闭。"], ["variables", "变量结算", "MVU 卡强烈建议不要关闭。关闭后剧情仍会推进，但变量和状态栏可能不再同步。普通卡不执行此任务。"], ["posture", "人物姿势结算", "总结本轮结束时人物的位置、动作和姿势。"], ["characterDesign", "人物设计档案", "按需建立、补充人物档案。人物较多时会增加等待时间和 Token 用量；关闭后候选任务也不再自动设计人物。"]].map(function (item) {
						return React.createElement("label", { key: item[0], className: "dsh-tavern-settings-row" },
							React.createElement("span", { className: "dsh-tavern-settings-copy" }, React.createElement("span", { className: "dsh-tavern-settings-title" }, item[1]), React.createElement("span", { className: "dsh-tavern-settings-desc" }, item[2])),
							React.createElement("span", { className: "dsh-tavern-settings-switch" }, React.createElement("input", { type: "checkbox", checked: state.backgroundTasks[item[0]], disabled: state.loading || state.busy, "aria-label": item[1], "aria-describedby": state.error?id+"-settings-error":undefined, onChange: function (event) { void setBackgroundTask(item[0], event.target.checked); } }), React.createElement("span", { className: "dsh-tavern-settings-track", "aria-hidden": "true" })));
					})),
                    state.error?h('div',{id:id+'-settings-error',role:'alert',className:'dsh-tavern-settings-error'},state.errorPhase+'失败：'+state.error,h('button',{className:'dsh-tavern-btn',disabled:state.busy||state.loading,onClick:()=>state.errorPhase==='读取'?readSettings():retry.current?.()},state.errorPhase==='读取'?'重新读取':'重试保存')):null,
                    state.notice?h('p',{role:'status'},state.notice):null,
                    state.sceneImages?h(SceneImageSettings):null),
                panel('writing',h(TavernWritingSkills)),
                panel('display',h('h3',null,'显示与候选'),h(DisplayPreferencesSettings),h(CandidatePreferencesSettings),h(TavernTextColorSettings),h(R47ReadingSettings)),
                panel('context',h('h3',null,'世界书与上下文'),h(WorldBookRecallSettings),h(ContextCompactionSettings)),
                panel('storage',h('h3',null,'存储与恢复'),h(TavernCapacitySettings),h(TavernRecoverySettings)),
                panel('advanced',h('h3',null,'高级与诊断'),
                    h('details',{'aria-label':'Fake-IP 连接模式'},h('summary',null,'网络连接：信任本机代理'),h('p',null,'使用系统解析结果，包括代理分配的 Fake-IP；不另查公共 DNS，不更改系统 IP 或代理配置。最终出口由现有代理规则决定，HTTPS 证书仍须有效。')),
                    h(TavernBackgroundGenerationSettings),h(TavernToolWorkbench)));
        }

        function UserPreferenceProfileTab(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const h = React.createElement;
			const sessionId = props.scope && props.scope.sessionId || "";
			const [record, setRecord] = React.useState(null);
			const [currentConversation, setCurrentConversation] = React.useState(null);
			const [editing, setEditing] = React.useState(false);
			const [injectionText, setInjectionText] = React.useState("");
			const profileDirty=editing&&injectionText!==String(record?.confirmed?.injectionText||"");
			React.useEffect(()=>{props.onDirty?.(profileDirty);return()=>props.onDirty?.(false)},[profileDirty]);
			const [busy, setBusy] = React.useState(false);
			const [dimensionsOpen, setDimensionsOpen] = React.useState(false);
			const [answersOpen, setAnswersOpen] = React.useState(false);
			const [choosing, setChoosing] = React.useState(false);
			const editingRef = React.useRef(editing);
			editingRef.current = editing;
			const refreshRef = React.useRef(null);
			const profileTaskPending = React.useRef(false);
			const [error, setError] = usePersistentError("用户画像");
			function applyResult(result) {
				const next = result && result.userProfile || null;
				setRecord(next);
				if (result && Object.prototype.hasOwnProperty.call(result, "currentConversation")) setCurrentConversation(result.currentConversation || null);
				if (!editingRef.current && next && next.confirmed) {
					setInjectionText(String(next.confirmed.injectionText || ""));
				}
			}
			React.useEffect(function () {
				const refresh = createUserProfileRefreshModule({
					load: function () { return rpc("getUserPreferenceProfile", { sessionId: sessionId }, sessionId); },
					onValue: applyResult,
					onSuccess: function () { setError(""); },
					onError: function (err) { setError(String(err && err.message || err)); }
				});
				refreshRef.current = refresh;
				refresh.request();
				function onData(event) { if (tavernDataChangeAffects(event, ["user-profile", "sessions"], "user-profile")) refresh.request(); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () { refresh.dispose(); if (refreshRef.current === refresh) refreshRef.current = null; window.removeEventListener("dsh-tavern-data-changed", onData); };
			}, [sessionId]);
            async function manageProfile(action, profileId) {
                if (busy || editing || profileTaskPending.current) return;
                profileTaskPending.current = true; setBusy(true); setError("");
                try {
                    let name;
                    if (action !== "select" && action !== "default") {
                        name = await askTavernText({ title: action === "create" ? "新画像名称" : "画像名称", initialValue: action === "rename" ? record.name : "", maxLength: 80 });
                        if (!name) return;
                    }
                    if (refreshRef.current) refreshRef.current.invalidate();
                    const result = await rpc("manageUserPreferenceProfile", { action: action, profileId: profileId, name: name }, sessionId);
                    if (refreshRef.current) refreshRef.current.invalidate();
                    applyResult(result); notifyTavernDataChanged(["user-profile"], "user-profile");
                } catch (err) { setError(String(err && err.message || err)); }
                finally { profileTaskPending.current = false; setBusy(false); }
            }
			function openAgentTask() {
				if (busy || editing || profileTaskPending.current) return;
				profileTaskPending.current = true; setBusy(true);
				const detail = { handled: false, onSettled: function () { profileTaskPending.current = false; setBusy(false); } };
				window.dispatchEvent(new CustomEvent("dsh-tavern-open-user-profile-task", { detail: detail }));
				if (!detail.handled) { detail.onSettled(); setError("创作工作台尚未就绪，请稍后重试。"); }
			}
			async function toggleCurrent(applySelected, profileId) {
				if (!currentConversation || busy) return;
				const enabled = applySelected === true;
				if (!(await askConfirm((enabled ? "开启" : "关闭") + "当前游戏的用户画像会修改 system 提示词，使原有提示词缓存失效，下次生成可能增加耗时和费用。已有对话和变量会保留，从下一轮生效。继续吗？"))) return;
				setBusy(true); setError("");
				if (refreshRef.current) refreshRef.current.invalidate();
				try {
					const result = await rpc("setConversationUserProfileEnabled", { sessionId: sessionId, enabled: enabled, profileId: enabled ? (profileId || record.profileId) : undefined }, sessionId);
					if (refreshRef.current) refreshRef.current.invalidate();
					applyResult(result);
					setChoosing(false);
					notifyTavernDataChanged(["user-profile", "sessions"], "user-profile");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			function beginEdit() {
				if (!record || !record.confirmed) return;
				setInjectionText(String(record.confirmed.injectionText || ""));
				setEditing(true);
			}
			async function saveEdit() {
				if (!injectionText.trim() || busy) return;
				if (!(await askConfirm("保存画像修改？已开始的游戏会保留原来的内容，直到你主动更新。"))) return;
				setBusy(true); setError("");
				if (refreshRef.current) refreshRef.current.invalidate();
				try {
					const result = await rpc("updateUserPreferenceProfile", { profileId: record.profileId, expectedRevision: record.confirmedRevision, summary: record.confirmed.summary, injectionText: injectionText }, sessionId);
					if (refreshRef.current) refreshRef.current.invalidate();
					applyResult(result);
					setEditing(false);
					notifyTavernDataChanged(["user-profile"], "user-profile");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			const profiles = record && record.profiles || [];
			async function confirmDraft() {
				if (busy || editing || !record?.hasDraft) return;
				setBusy(true); setError("");
				try {
					const result = await confirmTavernAction({action:"profile-confirm",profileId:record.profileId,sessionId:sessionId}, {rpc:rpc,confirm:async message => (await askConfirm(message))});
					if (result) { if (refreshRef.current) refreshRef.current.invalidate(); applyResult(result); notifyTavernDataChanged(["user-profile"],"user-profile"); }
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			const draftPreview = record?.hasDraft ? h("section",{className:"dsh-tavern-profile-draft"},
				h("h4",null,"待确认草案"), h("p",{style:{whiteSpace:"pre-wrap"}},String(record.draft?.summary || "")),
				h("p",{style:{whiteSpace:"pre-wrap"}},"实际注入摘要：\n"+String(record.draft?.injectionText || "")),
				h("button",{className:"dsh-tavern-btn",disabled:busy || editing,onClick:confirmDraft},"查看并确认草案")) : null;
			const active = currentConversation && currentConversation.enabled ? profiles.find(function (item) { return item.id === (currentConversation.profileId || "default"); }) : null;
			const outdated = active && active.confirmedRevision > currentConversation.revision;
			const header = props.embedded ? null : h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "用户画像"));
			const controls = record ? h("div", { className: "dsh-tavern-profile-controls" },
				currentConversation ? h("section", { className: "dsh-tavern-profile-game", "aria-label": "当前游戏画像" },
					h("div", { className: "dsh-tavern-profile-section-title" }, "当前游戏"),
					h("div", { className: "dsh-tavern-profile-current" }, h("strong", null, currentConversation.enabled ? active && active.name || "默认画像" : "未使用画像"),
						h("div", { className: "dsh-tavern-user-profile-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy || editing, onClick: function () { setChoosing(!choosing); } }, currentConversation.enabled ? "更换" : "选择画像"), currentConversation.enabled ? h("button", { className: "dsh-tavern-btn", disabled: busy || editing, onClick: function () { toggleCurrent(false); } }, "停用") : null)),
					currentConversation.enabled ? h("details", null, h("summary",null,"本局实际使用的画像 · "+(active?.name || currentConversation.profileId)+" · 版本 "+currentConversation.revision),h("p",{style:{whiteSpace:"pre-wrap"}},currentConversation.snapshot)) : null,
					outdated ? h("div", { className: "dsh-tavern-profile-update" }, h("span", null, "画像已修改，这局仍使用修改前的内容。"), h("button", { className: "dsh-tavern-btn", disabled: busy || editing, onClick: function () { toggleCurrent(true, active.id); } }, "更新到当前游戏")) : null,
					choosing ? h("div", { className: "dsh-tavern-profile-choices" }, h("p", null, "选择后会提示缓存失效，确认才生效。"), profiles.filter(function (item) { return item.hasConfirmed; }).map(function (item) { return h("button", { key: item.id, className: "dsh-tavern-btn", disabled: busy || item.id === active?.id, onClick: function () { toggleCurrent(true, item.id); } }, item.name + (item.id === active?.id ? " · 使用中" : "")); }), !profiles.some(function (item) { return item.hasConfirmed; }) ? h("p", null, "还没有可用画像，请先在下方建立并确认。") : null) : null
				) : null,
				h("section", { className: "dsh-tavern-profile-default" }, h("label", { htmlFor: "tavern-profile-default" }, "新游戏默认画像"), h("select", { id: "tavern-profile-default", value: record.defaultProfileId || "", disabled: busy || editing, onChange: function (event) { manageProfile("default", event.target.value); } }, h("option", { value: "" }, "不启用"), profiles.filter(function (item) { return item.hasConfirmed; }).map(function (item) { return h("option", { key: item.id, value: item.id }, item.name); })), h("small", null, "只影响新开的游戏。")),
				h("section", { className: "dsh-tavern-profile-library" }, h("div", { className: "dsh-tavern-profile-section-title" }, "画像库"), h("div", { className: "dsh-tavern-profile-library-bar" }, h("select", { "aria-label": "查看画像", value: record.profileId, disabled: busy || editing, onChange: function (event) { manageProfile("select", event.target.value); } }, profiles.map(function (item) { return h("option", { key: item.id, value: item.id }, item.name); })), h("button", { className: "dsh-tavern-btn", disabled: busy || editing, onClick: function () { manageProfile("create"); } }, "新建"), h("button", { className: "dsh-tavern-btn", disabled: busy || editing, onClick: function () { manageProfile("rename", record.profileId); } }, "重命名")), h("small", null, "在这里查看和编辑，不会改变游戏使用的画像。"))
			) : null;
			if (record === null) return h("div", { className: "dsh-tavern-user-profile" }, header, h("div", { className: "dsh-tavern-user-profile-body" }, error ? h("div", { className: "dsh-card-error" }, error) : h("div", { className: "dsh-tavern-status-empty" }, "正在读取用户画像…")));
			if (!record.hasConfirmed) return h("div", { className: "dsh-tavern-user-profile" }, header, controls, draftPreview,
				h("div", { className: "dsh-tavern-user-profile-body" },
					error ? h("div", { className: "dsh-card-error" }, error) : null,
					h("div", { className: "dsh-tavern-status-empty" }, record.hasDraft ? "已有未确认草案，可交给创作工作台 AI 继续核对。" : "通过分批访谈建立长期游玩与写作偏好。"),
					h("div", { className: "dsh-tavern-user-profile-actions" }, h("button", { className: "dsh-tavern-script-primary", disabled: busy, onClick: openAgentTask }, record.hasDraft ? "继续核对用户画像" : "开始建立用户画像"))
			));
			const confirmed = record.confirmed || {};
			const dimensions = Array.isArray(confirmed.dimensions) ? confirmed.dimensions : [];
			const rawAnswers = Array.isArray(confirmed.rawAnswers) ? confirmed.rawAnswers : [];
			return h("div", { className: "dsh-tavern-user-profile" }, header, controls, draftPreview,
				h("div", { className: "dsh-tavern-user-profile-body" },
					error ? h("div", { className: "dsh-card-error" }, error) : null,
					record.hasDraft ? h("div", { className: "dsh-tavern-extension-note" }, "存在尚未确认的新草案；当前仍使用已确认版本。") : null,
					editing ? h("div", { className: "dsh-tavern-user-profile-editor" },
						h("div", { className: "dsh-tavern-status-label", style: { marginTop: "14px" } }, "画像内容"),
						h("textarea", { value: injectionText, onChange: function (event) { setInjectionText(event.target.value); } }),
						h("div", { className: "dsh-tavern-user-profile-meta" }, "保存到画像库，不会自动改变正在玩的游戏。"),
						h("div", { className: "dsh-tavern-user-profile-actions" },
							h("button", { className: "dsh-tavern-script-primary", disabled: busy || !injectionText.trim(), onClick: saveEdit }, "保存并确认修改"),
							h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setEditing(false); } }, "取消")
						)
					) : h(React.Fragment, null,
						h("div", { className: "dsh-tavern-status-label", style: { marginTop: "14px" } }, "画像内容"),
						h("div", { className: "dsh-tavern-user-profile-text" }, String(confirmed.injectionText || "")),
						dimensions.length ? h("details", { open: dimensionsOpen, onToggle: function (event) { setDimensionsOpen(event.currentTarget.open); } },
							h("summary", null, "偏好维度 · " + dimensions.length),
							dimensionsOpen ? dimensions.map(function (item, index) {
								return h("div", { key: item.id || index, className: "dsh-tavern-user-profile-dimension" },
									h("b", null, String(item.label || item.id || "偏好")),
									h("p", null, String(item.conclusion || "")),
									h("div", { className: "dsh-tavern-user-profile-meta" }, "置信度：" + String(item.confidence || "uncertain") + (item.evidence ? " · 依据：" + String(item.evidence) : ""))
								);
							}) : null
						) : null,
						rawAnswers.length ? h("details", { open: answersOpen, onToggle: function (event) { setAnswersOpen(event.currentTarget.open); } },
							h("summary", null, "原始回答 · " + rawAnswers.length),
							answersOpen ? rawAnswers.map(function (item, index) {
								return h("div", { key: index, className: "dsh-tavern-user-profile-dimension" },
									h("b", null, String(item.question || "问题")),
									h("p", null, String(item.answer || ""))
								);
							}) : null
						) : null,
						h("div", { className: "dsh-tavern-user-profile-actions" },
							h("button", { className: "dsh-tavern-script-primary", onClick: beginEdit }, "直接修改"),
							h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: openAgentTask }, "交给创作工作台 AI 调查/修改")
						)
					)
			));
		}

		function createUserPreferenceProfileFeatureModule() {
			function register(input) {
				const ctx = input.ctx;
				return ctx.effect(() => ctx.betterSidebar.registerTab({
					id: "dsh-tavern:user-profile",
					title: "用户画像",
					order: 3,
					single: true,
					component: UserPreferenceProfileTab
				}), "dsh-tavern: Better Sidebar user profile tab");
			}
			return Object.freeze({ register: register });
		}
		const userPreferenceProfileFeature = createUserPreferenceProfileFeatureModule();

		function SystemPromptSidebarTab() {
            const askConfirm = useTavernConfirm("SystemPromptSidebarTab");
			const h = React.createElement;
			const [state, setState] = React.useState({ loading: true, busy: false, prompts: [], systemAppendEnabled: false, drafts: {}, error: "", notice: "" });
			const importInput = React.useRef(null);
			function accept(result, notice, savedNames = []) {
				const value = result && result.systemPrompts || {};
				setState(current => { const drafts = savedNames === '*' ? {} : Object.fromEntries(Object.entries(current.drafts).filter(([name]) => !savedNames.includes(name))); return { loading: false, busy: false, prompts: Array.isArray(value.prompts) ? value.prompts : [], systemAppendEnabled: value.systemAppendEnabled === true, drafts, error: "", notice: notice || "" }; });
			}
			async function load() {
				try { accept(await rpc("getSystemPrompts"), ""); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { loading: false, error: String(error && error.message || error) }); }); }
			}
			React.useEffect(function () { void load(); }, []);
			function draft(item) { return Object.prototype.hasOwnProperty.call(state.drafts, item.name) ? state.drafts[item.name] : String(item.text || ""); }
			function edit(name, value) { setState(function (current) { return Object.assign({}, current, { drafts: Object.assign({}, current.drafts, { [name]: value }), error: "", notice: "" }); }); }
			async function toggleSystemAppend(enabled) {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try {
					const result = await rpc("updateTavernSettings", { patch: { systemAppendEnabled: enabled } });
					setState(function (current) { return Object.assign({}, current, { busy: false, systemAppendEnabled: result.settings.systemAppendEnabled === true, notice: enabled ? "已开启，将从下一次请求开始生效。" : "已关闭，已保存的内容仍然保留。" }); });
				} catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}

			async function save(item) {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("updateSystemPrompt", { name: item.name, text: draft(item) }), item.name === "system-append" && !state.systemAppendEnabled ? "内容已保存，开启开关后生效。" : "已保存，将从下一次相关调用开始生效。", [item.name]); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function restore(item) {
				if (!item.customized) { edit(item.name, String(item.text || "")); return; }
				if (!(await askConfirm("恢复“" + item.label + "”的系统默认内容？"))) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("updateSystemPrompt", { name: item.name, text: null }), "已恢复该项默认内容。", [item.name]); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function restoreAll() {
				if (!(await askConfirm("恢复全部系统提示词为当前版本默认内容？此操作会清除全部自定义修改。"))) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("resetSystemPrompts"), "全部系统提示词已恢复默认。", '*'); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function importFile(file) {
				if (!file || !(await askConfirm("导入将覆盖当前整套系统提示词，是否继续？"))) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("importSystemPrompts", { payload: await parseTextResourceFile(file) }), "整套系统提示词已导入，附加指令按开关状态生效。", '*'); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function exportFile() {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try {
					const result = await rpc("exportSystemPrompts");
					const blob = new Blob([result.text], { type: "application/json" }); const url = URL.createObjectURL(blob); const link = document.createElement("a");
					link.href = url; link.download = result.name || "dsh-tavern-system-prompts.json"; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
					setState(function (current) { return Object.assign({}, current, { busy: false, notice: "已导出当前整套系统提示词。" }); });
				} catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			function row(item) {
				const value = draft(item); const dirty = value !== String(item.text || "");
				return h("details", { key: item.name, className: "dsh-tavern-prompt-row dsh-tavern-system-prompt-row role-system" },
					h("summary", { className: "dsh-tavern-prompt-head" }, h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.label), h("span", null, item.description)), item.name === "system-append" ? h("button", { type: "button", role: "switch", className: "dsh-tavern-prompt-state is-toggle " + (state.systemAppendEnabled ? "on" : "off"), disabled: state.busy, title: state.systemAppendEnabled ? "点击关闭附加指令" : "点击开启附加指令", "aria-label": "启用 system 附加指令", "aria-checked": state.systemAppendEnabled === true, onClick: function (event) { event.preventDefault(); event.stopPropagation(); void toggleSystemAppend(!state.systemAppendEnabled); } }) : h("span", { className: "dsh-tavern-prompt-state " + (item.customized ? "on" : "off") }, item.customized ? "已修改" : "默认")),
					h("div", { className: "dsh-tavern-prompt-editor" },
						h("label", { className: "dsh-tavern-prompt-editor-field full" }, "内容", h("textarea", { value: value, disabled: state.busy, onChange: function (event) { edit(item.name, event.target.value); }, "aria-label": item.label })),
						h("div", { className: "dsh-tavern-prompt-editor-actions" }, h("button", { className: "dsh-tavern-btn", disabled: state.busy || (!item.customized && !dirty), onClick: function () { void restore(item); } }, "恢复默认"), h("button", { className: "dsh-tavern-btn", disabled: state.busy || !dirty || (value.trim() === "" && item.name !== "system-append"), onClick: function () { void save(item); } }, "保存此项"))));
			}
			return h("div", { className: "dsh-tavern-presets" },
				h("div", { className: "dsh-tavern-status-head dsh-tavern-system-prompt-head" },
					h("div", { className: "dsh-tavern-status-title" }, "系统提示词"),
						h("div", { className: "dsh-tavern-question-sub" }, "选择全局系统提示词方案，从下一次请求生效"),
					h("div", { className: "dsh-tavern-system-prompt-top-actions" }, h("button", { className: "dsh-tavern-btn", disabled: state.busy, onClick: function () { importInput.current && importInput.current.click(); } }, "导入 JSON"), h("button", { className: "dsh-tavern-btn", disabled: state.busy, onClick: function () { void exportFile(); } }, "导出 JSON"), h("input", { ref: importInput, type: "file", accept: ".json,application/json", style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; void importFile(file); event.target.value = ""; } }))),
				h("div", { className: "dsh-tavern-preset-detail dsh-tavern-system-prompt-body" },
                    h(R47SystemPromptSets,{hasDrafts:Object.keys(state.drafts).length>0,onChanged:()=>void load()}),
                    h(R47SettingsBundle),
					h("div", { className: "dsh-tavern-system-prompt-warning", role: "note" }, "警告：修改系统提示词可能导致正文生成异常、人物卡指令冲突、后台任务失败或输出格式失效。不了解其作用时请保持默认；出现问题时请恢复默认。"),
					h("div", { className: "dsh-tavern-preset-detail-actions" }, h("button", { className: "dsh-tavern-btn danger", disabled: state.busy || !state.prompts.some(function (item) { return item.customized; }), onClick: function () { void restoreAll(); } }, "全部恢复默认")),
					state.notice ? h("div", { className: "dsh-tavern-system-prompt-status", role: "status" }, state.notice) : null,
					state.error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, state.error) : null,
					state.loading ? h("div", { className: "dsh-tavern-status-empty" }, "正在读取系统提示词…") : state.prompts.map(row)));
		}

		function createResourcesLibraryFeatureModule() {
			function TavernResourcesTab(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
				const [resources, setResources] = React.useState({ resources: [] });
				const [cards, setCards] = React.useState([]);
				const [selectedCardPaths, setSelectedCardPaths] = React.useState({});
				const [view, setView] = React.useState(null);
				const [openedScript, setOpenedScript] = React.useState(null);
                const pageRequest = React.useRef(0);
                const [copyNotice,setCopyNotice]=React.useState("");
                const [bookGroups,saveBookGroups]=useReadingPreference("dsh-tavern:book-groups",{});
				const [error, setError] = usePersistentError("剧本库");
			const [busy, setBusy] = React.useState(false);
			const sourceInput = React.useRef(null);
			const resourceRequest = React.useRef(0), resourceSession = React.useRef(props.sessionId);
			resourceSession.current = props.sessionId;
			function refresh() {
					const request = ++resourceRequest.current, session = props.sessionId;
					return Promise.all([rpc("listResources", {}, props.sessionId), props.sessionId ? rpc("getSession", { sessionId: props.sessionId }, props.sessionId) : Promise.resolve(null)]).then(function (all) {
						if (request !== resourceRequest.current || session !== resourceSession.current) return;
						setResources(all[0] || { resources: [] });
						setView(all[1] && all[1].view ? all[1].view : null);
						setCards(all[0] && all[0].cards || []);
					setError("");
				}, function (err) { if (request === resourceRequest.current && session === resourceSession.current) setError(String(err && err.message || err)); });
			}
			async function importSourceResource(file) {
				if (!file) return;
				setBusy(true); setError("");
				try { await rpc("importSource", { payload: await parseTextResourceFile(file) }, props.sessionId); await refresh(); notifyTavernDataChanged(["scripts"], "resources"); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
				async function openScript(item, page = 0) {
                    const id = ++pageRequest.current;
					setBusy(true); setError("");
					try {
						const result = await rpc("getResourcePage", { path: item.path, page, revision:item.revision }, props.sessionId);
                        if (id === pageRequest.current) setOpenedScript({ ...result, title:item.title });
                    } catch (err) { if (id === pageRequest.current) setError(String(err && err.message || err)); }
                    finally { if (id === pageRequest.current) setBusy(false); }
				}
			React.useEffect(function () {
                setOpenedScript(null); setBusy(false);
				refresh();
				function onData(event) { if (tavernDataChangeAffects(event, ["scripts", "cards", "sessions"], "resources")) refresh(); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () { resourceRequest.current += 1; pageRequest.current++; window.removeEventListener("dsh-tavern-data-changed", onData); };
			}, [props.sessionId]);
			const h = React.createElement;
			const mounted = view && view.workspace && Array.isArray(view.workspace.mountedResources) ? view.workspace.mountedResources : [];
			function isMounted(kind, path) {
				return mounted.some(function (item) { return item && item.kind === kind && item.path === path; });
			}
			async function renameResource(item, label) {
				const current = item.path.split("/").pop();
				const name = await askTavernText({ title: "重命名文件", initialValue: current, maxLength: 120 });
				if (name === null || name === current) return;
				setBusy(true); setError("");
				try { const result=await rpc("renameResource", { path: item.path, name: name }, props.sessionId); if (bookGroups[item.path]) { const next={...bookGroups,[result.resource.path]:bookGroups[item.path]}; delete next[item.path];saveBookGroups(next); } await refresh(); notifyTavernDataChanged(["scripts", "cards", "sessions"], "resources"); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
				async function deleteResource(item) {
					if (!(await askConfirm("删除剧本“" + item.title + "”吗？\n工作版和原版都会删除。"))) return;
				setBusy(true); setError("");
				try { await rpc("deleteResource", { path: item.path }, props.sessionId); if (bookGroups[item.path]) {const next={...bookGroups};delete next[item.path];saveBookGroups(next);} await refresh(); notifyTavernDataChanged(["scripts", "cards", "sessions"], "resources"); }
				catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function bindScriptToCard(item) {
					const cardPath = selectedCardPaths[item.path] || "";
					if (!cardPath) return;
					setBusy(true); setError("");
					try { await rpc("bindScript", { cardPath: cardPath, path: item.path }, props.sessionId); await refresh(); notifyTavernDataChanged(["scripts", "cards"], "resources"); }
					catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function unbindScriptFromCard(item, boundCard) {
					if (!(await askConfirm("解除剧本《" + item.title + "》与人物卡“" + boundCard.name + "”的绑定吗？"))) return;
					setBusy(true); setError("");
					try { await rpc("deleteScript", { cardPath: boundCard.path }, props.sessionId); await refresh(); notifyTavernDataChanged(["scripts", "cards"], "resources"); }
					catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				function row(kind, item) {
					const path = item.path;
					const label = item.title;
					const boundCard = kind === "source" && Array.isArray(item.boundCards) ? item.boundCards[0] : null;
					const availableCards = cards.filter(function (card) { return !card.readError && card.script == null; });
					const meta = (item.chunkCount ? item.chunkCount + " 块 · " : "") + (boundCard ? "已绑定：" + boundCard.name : "未绑定");
					const on = isMounted(kind, path);
					const name = h("button", { className: "dsh-tavern-resource-name dsh-tavern-resource-open", title: "查看工作版：" + label, onClick: function () { openScript(item); } }, label);
					const binding = boundCard
						? h("div", { className: "dsh-tavern-resource-binding" }, h("span", { className: "dsh-tavern-resource-meta" }, "专属人物卡：" + boundCard.name), h("button", { className: "dsh-tavern-resource-at", disabled: busy, onClick: function () { unbindScriptFromCard(item, boundCard); } }, "解绑"))
						: h("div", { className: "dsh-tavern-resource-binding" }, h("select", { value: selectedCardPaths[item.path] || "", disabled: busy || !availableCards.length, onChange: function (event) { const cardPath = event.target.value; setSelectedCardPaths(function (current) { return Object.assign({}, current, { [item.path]: cardPath }); }); } }, h("option", { value: "" }, availableCards.length ? "选择未绑定人物卡" : "暂无未绑定人物卡"), availableCards.map(function (card) { return h("option", { key: card.path, value: card.path }, card.name); })), h("button", { className: "dsh-tavern-resource-at", disabled: busy || !selectedCardPaths[item.path], onClick: function () { bindScriptToCard(item); } }, "绑定人物卡"));
					return h("div", { key: path, className: "dsh-tavern-resource-row" },
					name,
					meta ? h("span", { className: "dsh-tavern-resource-meta" }, meta) : null,
					h(TavernDetailsMenu,{className:"dsh-tavern-resource-more",label:"更多",title:"剧本操作："+label,menuClass:"dsh-tavern-resource-more-items"}, h("button",{className:"dsh-tavern-resource-at",onClick:async()=>{const value=await askTavernText({title:"剧本分组",initialValue:bookGroups[path]||"",description:"留空按绑定状态自动分组",maxLength:64}); if(value!==null) saveBookGroups({...bookGroups,[path]:value.trim()});}},"设置分组"), h("button", { className: "dsh-tavern-resource-at", disabled: busy, title: "重命名真实文件", onClick: function () { renameResource(item, label); } }, "重命名"), h("button", { className: "dsh-tavern-resource-at", disabled: busy, title: "删除剧本", onClick: function () { deleteResource(item); } }, "删除"), view && view.mode === "card" ? h("button", { className: "dsh-tavern-resource-at" + (on ? " mounted" : ""), title: on ? "再次在对话中引用" : "在对话中引用", onClick: function () { props.appendMention(kind, path, label); } }, "在对话中引用") : null),
						binding
				);
			}
			function group(title, kind, items, actions) {
				return h("section", { key:title,className: "dsh-tavern-resource-group" },
					h("div", { className: "dsh-tavern-resource-group-title" }, h("span", null, title + " · " + items.length), actions || null),
					items.length ? items.map(function (item) { return row(kind, item); }) : h("div", { className: "dsh-tavern-status-empty" }, "暂无")
				);
			}
				if (openedScript) return h(TavernScriptReader,{
                    key:openedScript.path,page:openedScript,sessionId:props.sessionId,busy,error,
                    onPage:index=>openScript(openedScript,index),
                    notice:copyNotice,onBack:()=>{pageRequest.current++;setBusy(false);setCopyNotice("");setOpenedScript(null)},
                    onSaved:async source=>{ setCopyNotice("已保存副本「"+source.title+"」。原剧本和人物卡绑定保持不变。");await refresh();notifyTavernDataChanged(["scripts"],"resources");await openScript(source) }
                });
                const sourceActions = h("div", { className: "dsh-tavern-resource-actions" }, h("button", { className: "dsh-tavern-resource-import", disabled: busy, onClick: function () { sourceInput.current && sourceInput.current.click(); } }, "导入剧本"), h("input", { ref: sourceInput, type: "file", accept: ".txt,.md,.json,.epub,text/plain,text/markdown,application/json,application/epub+zip", style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; importSourceResource(file); event.target.value = ""; } }));
				return h("div", { className: "dsh-tavern-resources" },
						h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "剧本库"), h("div", { className: "dsh-tavern-question-sub" }, "打开剧本可分页阅读、编辑并另存副本。更换绑定会影响使用该卡的剧本对话。")),
					h("div", { className: "dsh-tavern-resource-body" }, error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null, sourceActions, ...Array.from((resources.resources || []).reduce((groups,item)=>{const name=bookGroups[item.path] || (item.boundCards?.length ? "已绑定" : "未绑定"); if(!groups.has(name))groups.set(name,[]); groups.get(name).push(item);return groups;},new Map()), ([name,items])=>group(name,"source",items)),resources.resources?.length ? null : h("p",null,"暂无剧本"))
			);
		}
		function register(input) {
			const ctx = input.ctx;
			const appendMention = input.appendMention;
			return ctx.effect(() => ctx.betterSidebar.registerTab({
				id: "dsh-tavern:resources",
                createTab: createTavernVisibleSidebarTab('dsh-tavern:resources','剧本库'),
					title: "剧本库",
				order: 7,
				single: true,
				component: function (props) {
					return React.createElement(TavernResourcesTab, {
						sessionId: props.scope.sessionId,
						appendMention: function (kind, path, label) { appendMention(props.scope.sessionId, kind, path, label); },
					});
				}
			}), "dsh-tavern: Better Sidebar resources tab");
		}
		return Object.freeze({ register: register, Library: TavernResourcesTab });
		}
		const resourcesLibraryFeature = createResourcesLibraryFeatureModule();

		function groupPresetEntriesByPhase(preset) {
			const result = { front: [], middle: [], back: [], unassigned: [] };
			const entries = preset?.entries || [], assigned = new Set();
			const bySource = new Map(), byKey = new Map();
			entries.forEach(function (entry) {
				if (!bySource.has(entry.sourcePromptIndex)) bySource.set(entry.sourcePromptIndex, entry);
				if (!byKey.has(entry.entryKey)) byKey.set(entry.entryKey, entry);
			});
			["front", "middle", "back"].forEach(function (phase) {
				(preset?.dshPreset?.[phase] || []).forEach(function (item) {
					const entry = Number.isInteger(item.source?.sourcePromptIndex) ? bySource.get(item.source.sourcePromptIndex) : byKey.get(item.id || item.entryKey);
					if (entry && !assigned.has(entry)) { assigned.add(entry); result[phase].push(entry); }
				});
			});
			result.unassigned = entries.filter(entry => !assigned.has(entry));
			return result;
		}


			function createExternalPresetAndBypassPlanFeatureModule() {
			function usePresetCatalog(sessionId, errorSink) {
				const [catalog, setCatalog] = React.useState({ presets: [], activePresetPath: "", activePresetTitle: "", sessionMode: "" });
				const catalogRequest = React.useRef(0), catalogSession = React.useRef(sessionId);
				catalogSession.current = sessionId;
				function refresh() {
					const request = ++catalogRequest.current;
					return Promise.all([rpc("listPresets", {}, sessionId), sessionId ? rpc("getSession", { sessionId: sessionId }, sessionId) : Promise.resolve(null)]).then(function (all) {
						if (request !== catalogRequest.current || sessionId !== catalogSession.current) return null;
						const result = all[0] || {}; const view = all[1] && all[1].view;
						const next = { presets: result.presets || [], activePresetPath: result.activePresetPath || "", activePresetTitle: result.activePresetTitle || "", sessionMode: view && view.mode || "", runtimePreset: view && view.runtimePreset || null };
						setCatalog(next); if (errorSink) errorSink(""); return next;
					}, function (err) { if (request === catalogRequest.current && sessionId === catalogSession.current && errorSink) errorSink(String(err && err.message || err)); return null; });
				}
				React.useEffect(function () {
					refresh(); function onData(event) { if (tavernDataChangeAffects(event, ["presets", "sessions"], "presets")) refresh(); }
					window.addEventListener("dsh-tavern-data-changed", onData);
					return function () { catalogRequest.current += 1; window.removeEventListener("dsh-tavern-data-changed", onData); };
				}, [sessionId]);
				return [catalog, refresh];
			}

			function ExternalPresetLibraryTab(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
				const [error, setError] = usePersistentError("预设库");
				const [importFeedback, setImportFeedback] = React.useState(null);
				const [catalog, refresh] = usePresetCatalog(props.scope.sessionId, setError);
                const [presetUndo,setPresetUndo]=React.useState(null);
                const [folded,saveFolded]=useReadingPreference("dsh-tavern:preset-phase-folds",{});
				const [detailPath, setDetailPath] = React.useState("");
				const [preset, setPreset] = React.useState(null);
				const [entryDrafts, setEntryDrafts] = React.useState({});
				const dragEntry = React.useRef(null);
				const movingEntry = React.useRef(false);
				const [dragging, setDragging] = React.useState(false);
				const [regexDrafts, setRegexDrafts] = React.useState({});
                const presetDirty=Object.keys(entryDrafts).some(k=>{const e=preset?.entries?.find(e=>e.entryKey===k);return e&&JSON.stringify(entryDrafts[k])!==JSON.stringify(entryValue(e))})||Object.keys(regexDrafts).some(k=>{const e=preset?.extractableRegexScripts?.find(e=>e.regexKey===k);return e&&JSON.stringify(regexDrafts[k])!==JSON.stringify(regexValue(e))});
                React.useEffect(()=>{props.onDirty?.(presetDirty);return()=>props.onDirty?.(false)},[presetDirty]);
				const [busy, setBusy] = React.useState(false);
				const importInput = React.useRef(null), presetLoad = React.useRef(0);
				const h = React.createElement;
				async function importFile(file) {
					if (!file) return; setBusy(true); setError("");
					try { const choice=await askConfirm('导入「'+file.name+'」',{resourceImport:true});if(!choice)return;const result = await rpc("importPreset", { payload: await parseTextResourceFile(file),...choice }, props.scope.sessionId); setImportFeedback(result); await refresh(); await loadPreset(result.preset.path); notifyTavernDataChanged(["presets"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function selectPreset(path) {
					setBusy(true); setError("");
					try { await rpc("selectPreset", { path: path }, props.scope.sessionId); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function applyConversationPreset(path) {
					setBusy(true); setError("");
					try { const current=await confirmTavernPresetSwitch((method,args)=>rpc(method,args,props.scope.sessionId),askConfirm);if(!current)return;const result=await rpc("applyConversationPreset", { sessionId: props.scope.sessionId, path: path,expectedRevision:current.configRevision }, props.scope.sessionId);setPresetUndo(result.presetSwitch?.undo||null); await refresh(); liveTavernView.invalidate(props.scope.sessionId); if (props.onApplied) await props.onApplied(path); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
                async function undoConversationPreset(){setBusy(true);setError('');try{const result=await undoTavernPresetSwitch((method,args)=>rpc(method,args,props.scope.sessionId),askConfirm,presetUndo.archive);if(!result)return;setPresetUndo(null);await refresh();liveTavernView.invalidate(props.scope.sessionId);if(props.onApplied)await props.onApplied(result.presetPath);notifyTavernDataChanged(['presets','sessions'],'presets')}catch(err){setError(String(err?.message||err))}finally{setBusy(false)}}
				async function loadPreset(path) {
                    const request=++presetLoad.current;
					setBusy(true); setError("");
					try { const result = await rpc("getPreset", { path: path }, props.scope.sessionId); if(request!==presetLoad.current)return; setPreset(result.preset || null); setEntryDrafts({}); setRegexDrafts({}); setDetailPath(path); }
					catch (err) { if(request===presetLoad.current)setError(String(err && err.message || err)); }
					finally { if(request===presetLoad.current)setBusy(false); }
				}
                React.useEffect(()=>{if(props.initialPath)void loadPreset(props.initialPath);else if(props.regexOnly){presetLoad.current++;setPreset(null);setDetailPath('')}},[props.initialPath]);
				function entryValue(entry) { return { name: String(entry.name || ""), role: String(entry.role || "system"), content: String(entry.content || ""), enabled: entry.enabled === true }; }
				function regexValue(script) { return { name: String(script.name || ""), findRegex: String(script.findRegex || ""), replaceString: String(script.replaceString || ""), enabled: script.enabled === true }; }
				function entryDraft(entry) { return Object.assign({}, entryValue(entry), entryDrafts[entry.entryKey] || {}); }
				function regexDraft(script) { return Object.assign({}, regexValue(script), regexDrafts[script.regexKey] || {}); }
				function updateEntryDraft(entry, patch) { setEntryDrafts(function (current) { return Object.assign({}, current, { [entry.entryKey]: Object.assign({}, entryValue(entry), current[entry.entryKey] || {}, patch) }); }); }
				function updateRegexDraft(script, patch) { setRegexDrafts(function (current) { return Object.assign({}, current, { [script.regexKey]: Object.assign({}, regexValue(script), current[script.regexKey] || {}, patch) }); }); }
				async function movePresetEntry(entryKey, phase, beforeEntryKey = "") {
					if (!preset || busy || movingEntry.current || entryKey === beforeEntryKey) return;
					movingEntry.current = true; setBusy(true); setError("");
					try {
						const result = await rpc("movePresetEntry", { path: preset.path, entryKey, phase, beforeEntryKey, revision: preset.revision }, props.scope.sessionId);
						setPreset(result.preset); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets");
					} catch (error) { setError(String(error?.message || error)); }
					finally { movingEntry.current = false; setBusy(false); dragEntry.current = null; setDragging(false); }
				}
				function presetDropHandlers(phase, beforeEntryKey = "") {
					return {
						onDragOver: function (event) { if (dragEntry.current && !busy) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "move"; event.currentTarget.classList.add("is-drop-target"); } },
						onDragLeave: function (event) { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove("is-drop-target"); },
						onDrop: function (event) {
							if (!dragEntry.current || busy) return;
							event.preventDefault(); event.stopPropagation(); event.currentTarget.classList.remove("is-drop-target");
							const key = dragEntry.current; dragEntry.current = null; setDragging(false);
							void movePresetEntry(key, phase, beforeEntryKey);
						}
					};
				}
				function dropZone(phase, beforeEntryKey = "") {
					return h("div", { className: "dsh-tavern-preset-drop", "data-drop-phase": phase, "data-drop-before": beforeEntryKey, ...presetDropHandlers(phase, beforeEntryKey) });
				}
				async function savePresetEntry(entry) {
					if (!preset) return; setBusy(true); setError("");
					const draft = entryDraft(entry);
					try { await rpc("updatePresetEntry", { path: preset.path, entryKey: entry.entryKey, patch: { name: draft.name, role: draft.role, content: draft.content, enabled: draft.enabled } }, props.scope.sessionId); const result = await rpc("getPreset", { path: preset.path }, props.scope.sessionId); setPreset(result.preset || null); setEntryDrafts(function (current) { const next = Object.assign({}, current); delete next[entry.entryKey]; return next; }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function savePresetRegex(script) {
					if (!preset) return; setBusy(true); setError("");
					const draft = regexDraft(script);
					try { const result = await rpc("updatePresetRegex", { path: preset.path, regexKey: script.regexKey, patch: { name: draft.name, findRegex: draft.findRegex, replaceString: draft.replaceString, enabled: draft.enabled } }, props.scope.sessionId); setPreset(result.preset || null); setRegexDrafts(function (current) { const next = Object.assign({}, current); delete next[script.regexKey]; return next; }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function togglePresetEntry(entry) {
					if (!preset || entry.marker === true || !entry.edit || !Array.isArray(entry.edit.enabledPaths) || entry.edit.enabledPaths.length === 0) return;
					const enabled = entry.enabled !== true; setBusy(true); setError("");
					try { await rpc("updatePresetEntry", { path: preset.path, entryKey: entry.entryKey, patch: { enabled: enabled } }, props.scope.sessionId); const result = await rpc("getPreset", { path: preset.path }, props.scope.sessionId); setPreset(result.preset || null); setEntryDrafts(function (current) { if (!Object.prototype.hasOwnProperty.call(current, entry.entryKey)) return current; return Object.assign({}, current, { [entry.entryKey]: Object.assign({}, current[entry.entryKey], { enabled: enabled }) }); }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function togglePresetRegex(script) {
					if (!preset) return; const enabled = script.enabled !== true; setBusy(true); setError("");
					try { const result = await rpc("updatePresetRegex", { path: preset.path, regexKey: script.regexKey, patch: { enabled: enabled } }, props.scope.sessionId); setPreset(result.preset || null); setRegexDrafts(function (current) { if (!Object.prototype.hasOwnProperty.call(current, script.regexKey)) return current; return Object.assign({}, current, { [script.regexKey]: Object.assign({}, current[script.regexKey], { enabled: enabled }) }); }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function rename(item) {
                    if(presetDirty&&!(await askConfirm('重命名将放弃未保存的预设草稿，继续？')))return;
					const current = item.path.split("/").pop(); const name = await askTavernText({ title: "重命名外部预设", initialValue: current, maxLength: 120 });
					if (name === null || name === current) return;
					setBusy(true); setError("");
					try {
						const result = await rpc("renameResource", { path: item.path, name: name }, props.scope.sessionId);
						if (item.path === catalog.activePresetPath) await rpc("selectPreset", { path: result.resource.path }, props.scope.sessionId);
						await refresh(); if (detailPath === item.path) await loadPreset(result.resource.path); notifyTavernDataChanged(["presets", "sessions"], "presets");
					}
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function exportFile(item) {
					setBusy(true); setError("");
					try {
						const result = await rpc("exportPreset", { path: item.path }, props.scope.sessionId);
						const blob = new Blob([result.text], { type: "application/json" }); const url = URL.createObjectURL(blob); const link = document.createElement("a");
						link.href = url; link.download = result.name || "preset.json"; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
					} catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function remove(item) {
					if (!(await askConfirm("删除外部预设“" + item.title + "”吗？\n工作版和原版都会删除；已有对话保留。"))) return;
					setBusy(true); setError("");
					try {
						await rpc("deletePreset", { path: item.path }, props.scope.sessionId); setDetailPath(""); setPreset(null); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets");
					}
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				const inCardMode = catalog.sessionMode === "card";
				const entryGroups = groupPresetEntriesByPhase(preset), entryPositions = new Map();
				["front", "middle", "back"].forEach(phase => entryGroups[phase].forEach((entry, index) => entryPositions.set(entry, { phase, index })));
				function entryRow(entry) {
					const groups = entryGroups, position = entryPositions.get(entry);
					const phase = position?.phase, index = position ? position.index : -1;
					const handle = phase ? h("button", { type: "button", className: "dsh-tavern-preset-drag", disabled: busy, draggable: !busy, "aria-label": "拖动条目：" + entry.name, title: "拖动排序或移到其他分段",
						onClick: event => { event.preventDefault(); event.stopPropagation(); },
						onDragStart: event => { event.stopPropagation(); dragEntry.current = entry.entryKey; event.dataTransfer.setData("text/plain", entry.entryKey); event.dataTransfer.effectAllowed = "move"; setDragging(true); },
						onDragEnd: event => { event.stopPropagation(); dragEntry.current=null;setDragging(false);event.currentTarget.closest(".dsh-tavern-presets")?.querySelectorAll(".is-drop-target").forEach(node=>node.classList.remove("is-drop-target")); }
					}, "⠿") : null;
					const draft = entryDraft(entry); const editable = entry.marker !== true && entry.edit && entry.edit.promptPath; const toggleable = entry.marker !== true && entry.edit && Array.isArray(entry.edit.enabledPaths) && entry.edit.enabledPaths.length > 0; const dirty = JSON.stringify(draft) !== JSON.stringify(entryValue(entry));
					const state = toggleable ? h("button", { type: "button", role: "switch", className: "dsh-tavern-prompt-state is-toggle " + (entry.enabled ? "on" : "off"), disabled: busy, title: entry.enabled ? "点击停用此条目" : "点击启用此条目", "aria-label": entry.name + "启用状态", "aria-checked": entry.enabled === true, onClick: function (event) { event.preventDefault(); event.stopPropagation(); togglePresetEntry(entry); } }) : h("span", { className: "dsh-tavern-prompt-state " + (entry.enabled ? "on" : "off"), title: "系统占位状态只读" }, entry.enabled ? "启用" : "停用");
					return h("details", { key: entry.entryKey, className: "dsh-tavern-prompt-row role-" + String(entry.role || "system"), ...(phase ? presetDropHandlers(phase, entry.entryKey) : {}) },
						h("summary", { className: "dsh-tavern-prompt-head dsh-tavern-preset-entry-head" + (phase ? " has-drag" : "") }, handle, h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, entry.name), preset.orderSummary?.assistantPrefixCandidate === entry.entryKey ? h("small", { title: "发送顺序的尾项为 assistant。宏、深度插入及请求模式会影响实际尾部；接口需支持 assistant 续写。" }, "assistant 尾部候选") : null, h("span", null, String(entry.content || "").replace(/\s+/g, " ").trim() || (entry.marker ? "系统占位" : "空条目"))), state),
						editable ? h("div", { className: "dsh-tavern-prompt-editor" },
							phase ? h("div", { className: "dsh-tavern-prompt-editor-actions" },
								h("label", null, "移动到", h("select", { value: phase, disabled: busy, "aria-label": entry.name + "所在分段", onChange: event => movePresetEntry(entry.entryKey, event.target.value) }, h("option", { value: "front" }, "前段"), h("option", { value: "middle" }, "中段"), h("option", { value: "back" }, "后段"))),
								h("button", { disabled: busy || index === 0, onClick: () => movePresetEntry(entry.entryKey, phase, groups[phase][index - 1].entryKey) }, "上移"),
								h("button", { disabled: busy || index === groups[phase].length - 1, onClick: () => movePresetEntry(entry.entryKey, phase, groups[phase][index + 2]?.entryKey || "") }, "下移")) : null,
							h("label", { className: "dsh-tavern-prompt-editor-field" }, "名称", h("input", { type: "text", value: draft.name, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { name: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-field" }, "角色", h("select", { value: draft.role, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { role: event.target.value }); } }, h("option", { value: "system" }, "system"), h("option", { value: "user" }, "user"), h("option", { value: "assistant" }, "assistant"))),
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, "内容", h("textarea", { value: draft.content, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { content: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-toggle" }, h("input", { type: "checkbox", checked: draft.enabled, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { enabled: event.target.checked }); } }), "启用此条目"),
							h("div", { className: "dsh-tavern-prompt-editor-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy || !dirty, onClick: function () { savePresetEntry(entry); } }, "保存此条目")))
						: h("div", null, h("div", { className: "dsh-tavern-extension-note" }, "这是由兼容运行时填充的系统占位，不能在这里编辑。"), h("pre", { className: "dsh-tavern-prompt-content" }, entry.content || "[由运行时提供的占位]")));
				}
				function regexRow(script) {
					const draft = regexDraft(script); const dirty = JSON.stringify(draft) !== JSON.stringify(regexValue(script));
					const state = h("button", { type: "button", role: "switch", className: "dsh-tavern-prompt-state is-toggle " + (script.enabled ? "on" : "off"), disabled: busy, title: script.enabled ? "点击停用此正则" : "点击启用此正则", "aria-label": script.name + "启用状态", "aria-checked": script.enabled === true, onClick: function (event) { event.preventDefault(); event.stopPropagation(); togglePresetRegex(script); } });
					return h("details", { key: script.regexKey, className: "dsh-tavern-prompt-row role-regex" },
						h("summary", { className: "dsh-tavern-prompt-head" }, h("span", { className: "dsh-tavern-prompt-role" }, "REGEX"), h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, script.name), h("span", null, script.findRegex || "空查找规则")), state),
						h("div", { className: "dsh-tavern-prompt-editor" },
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, "名称", h("input", { type: "text", value: draft.name, disabled: busy, onChange: function (event) { updateRegexDraft(script, { name: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, "查找规则", h("textarea", { "aria-label":"查找规则", value: draft.findRegex, disabled: busy, onChange: function (event) { updateRegexDraft(script, { findRegex: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, "替换内容", h("textarea", { "aria-label":"替换内容", value: draft.replaceString, disabled: busy, onChange: function (event) { updateRegexDraft(script, { replaceString: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-toggle" }, h("input", { type: "checkbox", checked: draft.enabled, disabled: busy, onChange: function (event) { updateRegexDraft(script, { enabled: event.target.checked }); } }), "启用此正则"),
							h("div", { className: "dsh-tavern-prompt-editor-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy || !dirty, onClick: function () { savePresetRegex(script); } }, "保存此正则"))));
				}
				function phaseSection(phase, title, description, entries) {
					return h("section", { className: "dsh-tavern-preset-phase phase-" + phase, "aria-label": title, ...presetDropHandlers(phase) },
						h("div", { className: "dsh-tavern-preset-phase-head" }, h("div", null, h("button", { type:"button",className:"dsh-tavern-preset-phase-title","aria-expanded":!folded[preset.path+"|"+phase],onClick:()=>saveFolded({...folded,[preset.path+"|"+phase]:!folded[preset.path+"|"+phase]}) }, (folded[preset.path+"|"+phase]?"▸ ":"▾ ")+title), h("div", { className: "dsh-tavern-preset-phase-description" }, description)), h("span", { className: "dsh-tavern-preset-phase-count" }, entries.length + " 项")),
						!folded[preset.path+"|"+phase] && entries.map(entry => h(React.Fragment, { key: entry.entryKey }, dropZone(phase, entry.entryKey), entryRow(entry))), !folded[preset.path+"|"+phase] && dropZone(phase), entries.length || folded[preset.path+"|"+phase] ? null : h("div", { className: "dsh-tavern-preset-phase-empty" }, "此段暂无提示词，可将条目拖到这里"));
				}
                if(props.regexOnly)return h('div',{className:'dsh-tavern-presets','data-regex-editor':true},error?h('div',{className:'dsh-tavern-dock-error',role:'alert'},error):null,
                    preset&&preset.path===detailPath?h('div',{className:'dsh-tavern-preset-detail'},h('div',{className:'dsh-tavern-status-head'},h('strong',null,preset.title+' · '+(preset.extractableRegexScripts||[]).length+' 条正则'),presetDirty?h('button',{className:'dsh-tavern-btn',onClick:()=>{setEntryDrafts({});setRegexDrafts({})}},'放弃所有条目编辑'):null),...(preset.extractableRegexScripts||[]).map(regexRow)):h('p',null,props.initialPath?'正在读取正则…':'请选择含正则的外部预设。'));
				if (preset && preset.path === detailPath) {
					return h("div", { className: "dsh-tavern-presets" + (dragging ? " is-dragging" : "") },
					h("div", { className: "dsh-tavern-status-head" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { if(presetDirty){setError("请先保存或放弃预设编辑");return;}setDetailPath(""); setPreset(null); } }, "← 返回预设库"),presetDirty?h("button",{className:"dsh-tavern-btn",onClick:()=>{setEntryDrafts({});setRegexDrafts({})}},"放弃所有条目编辑"):null, h("div", { className: "dsh-tavern-status-title" }, preset.title)),
					h("div", { className: "dsh-tavern-preset-detail" }, h(TavernImportFeedback,{result:importFeedback}), error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null,
						h("div", { className: "dsh-tavern-preset-summary" }, h("b", null, "编辑前／中／后三段预设"), h("p", null, "前、中、后表示这些内容放在提示词的什么位置。点击条目就能修改；拖动左侧手柄可调整顺序或跨段移动，松开后自动保存。"), h("p", null, "修改会保存到共享预设库。使用这份预设的游戏默认在下一次请求自动取得更新，正在生成的回合保持原版本。顶栏“当前预设”可查看跟随状态和本局设置；显式固定版本或本局覆盖另行显示。切换到另一份预设可点击“应用到当前游戏”。"), h("p", null, "预设会影响游玩时的正文生成。DSH 和酒馆的工作方式不同，同一份预设不一定有同样的效果。"), h("p", null, "在创作工作台中引用预设，只是让 Agent 帮你查看或修改它；负责后台工作的 Agent 不使用这些预设。")),
						h(PresetCompatibilityReport, { report: preset.compatibility }),
						h("div", { className: "dsh-tavern-preset-detail-actions" }, isPlayMode(catalog.sessionMode) ? h("button", { className: "dsh-tavern-btn", disabled: busy || Object.keys(entryDrafts).length > 0 || Object.keys(regexDrafts).length > 0, title: "请先保存条目和正则的修改", onClick: function () { applyConversationPreset(preset.path); } }, "应用到当前游戏") : null,  h("button", { className: "dsh-tavern-btn", disabled: busy || catalog.activePresetPath === preset.path || !preset.recognized, onClick: function () { selectPreset(preset.path); } }, catalog.activePresetPath === preset.path ? "已选用 · 新开游玩生效" : "使用此预设（新开游玩）"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { exportFile(preset); } }, "导出"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { rename(preset); } }, "重命名"), h("button", { className: "dsh-tavern-btn danger", disabled: busy, onClick: function () { remove(preset); } }, "删除")),
						h("div", { className: "dsh-tavern-preset-section-title" }, "提示词三段 · " + (preset.entries || []).length + " 个源条目"),
						phaseSection("front", "前段", "放在系统提示词的开头，在 DSH 自带说明和聊天历史之前。适合写模型身份、世界背景和通用规则。", entryGroups.front),
						phaseSection("middle", "中段", "放进每轮的任务说明里，和这一轮的写作要求一起发给模型。适合写需要每轮提醒的叙事和文风要求。", entryGroups.middle),
						phaseSection("back", "后段", "放在发给模型的内容最末尾，在本轮输入和任务说明之后。适合最后再强调输出格式、篇幅等要求。", entryGroups.back),
						entryGroups.unassigned.some(entry => entry.ordered) ? h("details", { className: "dsh-tavern-preset-unassigned" }, h("summary", null, "顺序内占位与原生条目 · " + entryGroups.unassigned.filter(entry => entry.ordered).length + " 项"), h("p", null, "已列入酒馆发送顺序。人物卡、世界书、聊天历史等占位由兼容运行时展开；实际使用情况可在上下文查看器核对。"), entryGroups.unassigned.filter(entry => entry.ordered).map(entryRow)) : null,
						entryGroups.unassigned.some(entry => !entry.ordered) ? h("details", { className: "dsh-tavern-preset-unassigned" }, h("summary", null, "闲置条目（未加入发送顺序） · " + entryGroups.unassigned.filter(entry => !entry.ordered).length + " 项"), h("p", null, "这些源条目保留在预设文件中。仅修改启停不会将其加入酒馆发送顺序。"), entryGroups.unassigned.filter(entry => !entry.ordered).map(entryRow)) : null,
						h("p", { className: "dsh-tavern-question-sub" }, "快捷命令：/preset status 查看本局；/preset list 列出预设；/preset use 名称或路径 切换本局；/preset default 使用新局默认；/preset off 停用本局外部预设。"),
						h("div", { className: "dsh-tavern-preset-section-title" }, "正则脚本 · " + (preset.extractableRegexScripts || []).length), (preset.extractableRegexScripts || []).map(regexRow)));
				}
				return h("div", { className: "dsh-tavern-presets" },
					h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "预设库"), h("div", { className: "dsh-tavern-question-sub" }, "导入、选择和修改酒馆预设"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { importInput.current && importInput.current.click(); } }, "导入外部预设"), h("input", { ref: importInput, type: "file", accept: ".json,application/json", style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; importFile(file); event.target.value = ""; } })),
					h("div", { className: "dsh-tavern-preset-list" }, h(TavernImportFeedback,{result:importFeedback}), error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null,
						h("label", { className: "dsh-tavern-preset-selector" }, h("span", null, "新游戏默认预设"), h("select", { value: catalog.activePresetPath, disabled: busy, onChange: function (event) { selectPreset(event.target.value); } }, h("option", { value: "" }, "不使用外部预设（默认）"), catalog.presets.filter(function (item) { return item.valid === true && item.recognized === true; }).map(function (item) { return h("option", { key: item.path, value: item.path }, item.title); }))),
						props.showCurrentPresetSelector !== false && isPlayMode(catalog.sessionMode) ? h("label", { className: "dsh-tavern-preset-selector" }, h("span", null, "当前游戏预设（切换会使缓存失效）"), h("select", { value: catalog.runtimePreset && catalog.runtimePreset.id || "", disabled: busy, onChange: function (event) { applyConversationPreset(event.target.value); } }, h("option", { value: "" }, "不使用外部预设"), catalog.runtimePreset && !catalog.presets.some(function (item) { return item.path === catalog.runtimePreset.id; }) ? h("option", { value: catalog.runtimePreset.id }, catalog.runtimePreset.name + "（源文件已移除）") : null, catalog.presets.filter(function (item) { return item.valid === true && item.recognized === true; }).map(function (item) { return h("option", { key: item.path, value: item.path }, item.title); }))) : null,
						presetUndo?h("button",{className:"dsh-tavern-btn",disabled:busy||presetDirty,onClick:undoConversationPreset},"撤销最近一次预设切换"):null,
						h("div", { className: "dsh-tavern-preset-summary dsh-tavern-external-preset-notice" },
						h("strong", null, catalog.activePresetPath ? "新游戏默认预设：" + catalog.activePresetTitle : "新游戏默认使用内置设置"),
						h("p", { className: "dsh-tavern-preset-warning" }, h("strong", null, "使用建议："), "一般用内置设置就够了。想改文风或写法，可以在创作工作台中让 Agent 修改人物卡，也可以在游玩时用 Guide 告诉它你的要求。外部预设也会影响模型怎么写，使用前先看看里面写了什么。"),
						h("p", null, "酒馆的预设可以导入使用，但 DSH 和酒馆的工作方式不同，用起来不一定是原来的效果。"), h("p", null, "每局游戏默认跟随所用共享预设的更新：内容、条目启停、顺序、正则和设置在下一次请求生效。也可以切换当前游戏使用的预设；对话和变量保留。显式固定的局需先恢复跟随。"),
						h("p", null, "预设分成前、中、后三段，区别是放进提示词的位置："),
						h("p", null, h("strong", null, "前段："), "放在系统提示词开头，先告诉模型它是谁、故事背景是什么、要遵守哪些通用规则。"),
						h("p", null, h("strong", null, "中段："), "放进每轮的任务说明，提醒模型这一轮该怎么写，比如叙事方式和文风。"),
						h("p", null, h("strong", null, "后段："), "放在本轮发给模型的内容最末尾，最后再强调输出格式、篇幅等要求。")),
					catalog.presets.length ? catalog.presets.map(function (item) {
						return h("div", { key: item.path, className: "dsh-tavern-preset-row" },
								h("div", { className: "dsh-tavern-preset-row-head" }, h("button", { className: "dsh-tavern-preset-row-main", disabled: busy, title: "查看并编辑预设", onClick: function () { loadPreset(item.path); } }, h("b", null, item.title), h("span", null, "前 " + Number(item.phaseCounts && item.phaseCounts.front || 0) + " · 中 " + Number(item.phaseCounts && item.phaseCounts.middle || 0) + " · 后 " + Number(item.phaseCounts && item.phaseCounts.back || 0) + " · 正则 " + item.regexCount))),
							h("div", { className: "dsh-tavern-preset-row-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { loadPreset(item.path); } }, "打开预设 ›"), h("details", { className: "dsh-tavern-resource-more", onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }, onKeyDown: event => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary").focus(); } }, onClick: event => { if (event.target.closest("button:not(:disabled)")) event.currentTarget.open = false; } }, h("summary", { "aria-label": "预设操作：" + item.title }, "更多"), h("div", { className: "dsh-tavern-resource-more-items", role: "group", "aria-label": "预设操作：" + item.title }, h("button", { className: "dsh-tavern-btn", disabled: busy || presetDirty, onClick: function () { exportFile(item); } }, "导出"), h("button", { className: "dsh-tavern-btn", disabled: busy || presetDirty, onClick: function () { remove(item); } }, "删除预设"), inCardMode ? h("button", { className: "dsh-tavern-resource-at", disabled: busy, onClick: function () { props.appendMention("preset", item.path, item.title); } }, "在对话中引用") : null)))
						);
					}) : h("div", { className: "dsh-tavern-status-empty" }, "还没有外部预设。请先导入。")));
			}

			function register(input) {
				const ctx = input.ctx;
				const appendMention = input.appendMention;
				return ctx.effect(function () {
					const dispose = ctx.betterSidebar.registerTab({ id: "dsh-tavern:presets", title: "预设库", order: 4, single: true, createTab:createTavernVisibleSidebarTab('dsh-tavern:presets','预设库'), component: function (props) { return React.createElement(ExternalPresetLibraryTab, { scope: props.scope, appendMention: function (kind, path, label) { appendMention(props.scope.sessionId, kind, path, label); } }); } });
					return function () { if (typeof dispose === "function") dispose(); };
				}, "dsh-tavern: preset library");
			}
			return Object.freeze({ register: register, Library: ExternalPresetLibraryTab });
			}
			const presetLibraryFeature = createExternalPresetAndBypassPlanFeatureModule();

		function groupWorldBookEditorEntries(entries, query) {
			const groups = { constant: [], dynamic: [] };
			const needle = String(query || "").trim().toLocaleLowerCase();
			for (const [index, entry] of (entries || []).entries()) {
				if (needle && ![entry.comment, entry.title, entry.content, ...(entry.primaryKeys || []), ...(entry.secondaryKeys || [])].join("\n").toLocaleLowerCase().includes(needle)) continue;
				groups[entry && entry.constant === true ? "constant" : "dynamic"].push({ entry: entry, index: index });
			}
			return groups;
		}

        // @include modules/worldbook-manager.js

		const WORLD_BOOK_SORT_STORAGE_KEY = "dsh-tavern-worldbook-sort";
		function normalizeWorldBookSort(value) {
			const legacy = { imported: "newest", updated: "recent", name: "az" };
			const normalized = legacy[value] || value;
			return ["newest", "oldest", "recent", "az", "za"].includes(normalized) ? normalized : "newest";
		}
		function orderWorldBookCatalogItems(items, mode) {
			const selected = normalizeWorldBookSort(mode);
			return (items || []).slice().sort(function (left, right) {
				if (["newest", "oldest", "recent"].includes(selected)) {
					const field = selected === "recent" ? "updatedAt" : "importedAt";
					const direction = selected === "oldest" ? 1 : -1;
					const byTime = ((Number(left && left[field]) || 0) - (Number(right && right[field]) || 0)) * direction;
					if (byTime !== 0) return byTime;
				}
				const byName = String(left && left.name || "").localeCompare(String(right && right.name || ""), "zh-CN");
				if (byName !== 0) return selected === "za" ? -byName : byName;
				const leftPath = String(left && (left.path || left.cardPath) || "");
				const rightPath = String(right && (right.path || right.cardPath) || "");
				const byPath = leftPath.localeCompare(rightPath, "zh-CN");
				return selected === "za" ? -byPath : byPath;
			});
		}

		function createWorldBookLibraryFeatureModule() {
		function createWorldBookEditorRow(entry, index, format, updateEntry, removeEntry) {
			const h = React.createElement;
			function textList(value) { return (value || []).join(", "); }
			function parseList(value) { return String(value || "").split(/[,，\n]/).map(function (item) { return item.trim(); }).filter(Boolean); }
			function numeric(value, fallback) { const number = Number(value); return Number.isFinite(number) ? number : fallback; }
			function entryRow(entry, index) {
				return h("details", { key: entry.ref, className: "dsh-tavern-worldbook-entry", defaultOpen: String(entry.ref).startsWith("new:") },
					h("summary", { className: "dsh-tavern-worldbook-entry-head" }, entry.comment || entry.title || "未命名条目"),
					h("div", { className: "dsh-tavern-worldbook-entry-body" },
						h("div", { className: "dsh-tavern-worldbook-entry-actions" },
							h("label", null, h("input", { type: "checkbox", checked: entry.enabled !== false, onChange: function (event) { updateEntry(entry.ref, { enabled: event.target.checked }); } }), "启用"),
							h("button", { className: "dsh-tavern-worldbook-kind", onClick: function () { updateEntry(entry.ref, { constant: !entry.constant }); } }, entry.constant ? "常驻" : "非常驻")
						),
						h("div", { className: "dsh-tavern-card-field dsh-tavern-worldbook-content" }, h("label", null, "内容"), h("textarea", { className: "large", value: entry.content || "", onChange: function (event) { updateEntry(entry.ref, { content: event.target.value }); } })),
						h("details", { className: "dsh-tavern-worldbook-entry-settings" }, h("summary", null, "条目设置"),
						h("div", { className: "dsh-tavern-card-field" }, h("label", null, "标题 / 备注"), h("input", { value: entry.comment || "", onChange: function (event) { updateEntry(entry.ref, { comment: event.target.value, title: event.target.value }); } })),
						entry.constant ? null : h("label", null, "游玩召回扫描楼数（1–10，留空时无命中会补查上一楼相关条目）", h("input", {type:"number", min:1, max:10, value:entry.scanDepth ?? "", onChange:event=>updateEntry(entry.ref,{scanDepth:event.target.value===""?null:Math.max(1,Math.min(10,Number(event.target.value)))})})),
						entry.constant ? null : h("div", { className: "dsh-tavern-card-field" }, h("label", null, "主触发词"), h("input", { value: textList(entry.primaryKeys), placeholder: "逗号分隔；支持 /pattern/flags", onChange: function (event) { updateEntry(entry.ref, { primaryKeys: parseList(event.target.value) }); } })),
							entry.constant ? null : h("div", { className: "dsh-tavern-card-field" }, h("label", null, "二级触发词"), h("input", { value: textList(entry.secondaryKeys), placeholder: "逗号分隔", onChange: function (event) { updateEntry(entry.ref, { secondaryKeys: parseList(event.target.value) }); } })),
							h("div", { className: "dsh-tavern-worldbook-checks" },
							h("label", null, h("input", { type: "checkbox", checked: entry.selective === true, onChange: function (event) { updateEntry(entry.ref, { selective: event.target.checked }); } }), "使用二级条件"),
							h("label", null, h("input", { type: "checkbox", checked: entry.caseSensitive === true, onChange: function (event) { updateEntry(entry.ref, { caseSensitive: event.target.checked }); } }), "区分大小写"),
							h("label", null, h("input", { type: "checkbox", checked: entry.matchWholeWords === true, onChange: function (event) { updateEntry(entry.ref, { matchWholeWords: event.target.checked }); } }), "整词匹配")
						),
						h("div", { className: "dsh-tavern-worldbook-grid" },
							h("label", null, "排序", h("input", { type: "number", value: entry.order, onChange: function (event) { updateEntry(entry.ref, { order: numeric(event.target.value, 100) }); } })),
							h("label", null, "展示顺序", h("input", { type: "number", value: entry.displayIndex, onChange: function (event) { updateEntry(entry.ref, { displayIndex: numeric(event.target.value, index) }); } })),
						),
						h("details", null, h("summary", null, "兼容字段"),
							h("p", { className: "dsh-tavern-card-field-hint" }, "以下字段仅用于兼容 SillyTavern 导入、导出格式，不参与 DSH Tavern 游玩模式的世界书召回与注入逻辑；修改它们不会改变游玩模式的内置运行效果。人物卡脚本仍可读取这些字段。"),
							h("div", { className: "dsh-tavern-worldbook-grid" },
							h("label", null, "注入位置", h("input", { value: entry.position, onChange: function (event) { updateEntry(entry.ref, { position: format === "sillytavern-worldbook" ? numeric(event.target.value, 0) : event.target.value }); } })),
							h("label", null, "深度", h("input", { type: "number", value: entry.depth, onChange: function (event) { updateEntry(entry.ref, { depth: numeric(event.target.value, 4) }); } })),
							h("label", null, "概率 %", h("input", { type: "number", min: 0, max: 100, value: entry.probability, onChange: function (event) { updateEntry(entry.ref, { probability: numeric(event.target.value, 100) }); } })),
							h("label", null, "包含组", h("input", { value: entry.group || "", onChange: function (event) { updateEntry(entry.ref, { group: event.target.value }); } }))
						),
						h("div", { className: "dsh-tavern-worldbook-checks" },
							h("label", null, h("input", { type: "checkbox", checked: entry.probabilityEnabled !== false, onChange: function (event) { updateEntry(entry.ref, { probabilityEnabled: event.target.checked }); } }), "启用概率"),
							h("label", null, h("input", { type: "checkbox", checked: entry.vectorized === true, onChange: function (event) { updateEntry(entry.ref, { vectorized: event.target.checked }); } }), "向量候选"),
							h("label", null, h("input", { type: "checkbox", checked: entry.excludeRecursion === true, onChange: function (event) { updateEntry(entry.ref, { excludeRecursion: event.target.checked }); } }), "不被递归触发"),
							h("label", null, h("input", { type: "checkbox", checked: entry.preventRecursion === true, onChange: function (event) { updateEntry(entry.ref, { preventRecursion: event.target.checked }); } }), "不触发递归")
						)
						),
						),
						h("div", { className: "dsh-tavern-worldbook-danger-zone" },
							h("button", { className: "dsh-tavern-worldbook-del", onClick: function () { removeEntry(entry.ref); } }, "删除条目")
						)
					)
				);
			}
			return entryRow(entry, index);
		}
		function WorldBookEditor(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const initial = props.record && props.record.view ? props.record.view : { displayName: "", description: "", entries: [], diagnostics: [] };
			const [draft, setDraft] = React.useState(initial);
			const draftBase = React.useRef(initial);
			const entrySignatures = React.useRef(new WeakMap()), bookSignatures = React.useRef(new WeakMap()), entryRows = React.useRef(new Map());
			const editorLatest = React.useRef(null); editorLatest.current = { draft: draft, askConfirm: askConfirm };
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = usePersistentError("世界书编辑");
			const [query, setQuery] = React.useState("");
			function signature(value, book) {
				const cache = book ? bookSignatures.current : entrySignatures.current;
				if (!cache.has(value)) { const content = book ? Object.assign({}, value) : value; if (book) delete content.entries; cache.set(value, JSON.stringify(content)); }
				return cache.get(value);
			}
			function sameBook(a, b) {
				if (a === b) return true;
				const left = a.entries || [], right = b.entries || [];
				return left.length === right.length && signature(a, true) === signature(b, true) && left.every(function (entry, index) { return entry === right[index] || signature(entry) === signature(right[index]); });
			}
            const worldbookDirty=React.useMemo(function () { return !sameBook(draft, initial); }, [draft, initial]);
            React.useEffect(()=>{props.onDirty?.(worldbookDirty);return()=>props.onDirty?.(false)},[worldbookDirty]);
			React.useEffect(function () { if (sameBook(draft, draftBase.current)) { setDraft(initial); draftBase.current = initial; } else if (!sameBook(initial, draftBase.current)) setError('世界书已在别处修改，未保存草稿已保留。请核对后再保存。'); }, [props.record]);
			const h = React.createElement;
			function updateEntry(ref, patch) {
				setDraft(function (current) {
					const index = (current.entries || []).findIndex(function (entry) { return entry.ref === ref; });
					if (index < 0) return current;
					const entries = current.entries.slice(); entries[index] = Object.assign({}, entries[index], patch);
					return Object.assign({}, current, { entries: entries });
				});
			}
			function addEntry() {
				const entries = (draft.entries || []).concat([{
					ref: "new:" + Date.now() + ":" + Math.random(), comment: "新条目", title: "新条目", content: "", enabled: true,
					primaryKeys: [], secondaryKeys: [], constant: false, selective: false, selectiveLogic: 0, order: 100,
					position: initial.format === "sillytavern-worldbook" ? 0 : "after_char", depth: 4, role: 0,
					probabilityEnabled: true, probability: 100, caseSensitive: false, matchWholeWords: false,
				}]);
				setDraft(Object.assign({}, draft, { entries: entries }));
			}
			async function removeEntry(ref) {
				const entry = (editorLatest.current.draft.entries || []).find(function (item) { return item.ref === ref; });
				const title = entry && (entry.comment || entry.title) || "未命名条目";
				const askConfirm = editorLatest.current.askConfirm;
				if (!(await askConfirm("删除世界书条目“" + title + "”？\n保存世界书后才会正式删除。"))) return;
				if (!entry || !(editorLatest.current.draft.entries || []).includes(entry)) { setError("该条目已变化，请重新确认删除。"); return; }
				setDraft(function (current) { return Object.assign({}, current, { entries: (current.entries || []).filter(function (item) { return item !== entry; }) }); });
			}
			function entryPatch(entry) {
				return {
					comment: entry.comment, content: entry.content, enabled: entry.enabled, primaryKeys: entry.primaryKeys,
					secondaryKeys: entry.secondaryKeys, constant: entry.constant, selective: entry.selective,
					selectiveLogic: entry.selectiveLogic, vectorized: entry.vectorized, order: entry.order,
					displayIndex: entry.displayIndex, position: entry.position, depth: entry.depth, role: entry.role,
					probabilityEnabled: entry.probabilityEnabled, probability: entry.probability, scanDepth: entry.scanDepth,
					caseSensitive: entry.caseSensitive, matchWholeWords: entry.matchWholeWords,
					excludeRecursion: entry.excludeRecursion, preventRecursion: entry.preventRecursion, group: entry.group,
				};
			}
			async function save() {
				setBusy(true); setError("");
				try {
					const before = new Map((initial.entries || []).map(function (entry) { return [entry.ref, entry]; }));
					if (!sameBook(initial, draftBase.current) && !sameBook(draft, draftBase.current)) throw Error('世界书已在别处修改。草稿仍保留，请复制所需修改后重新打开，避免覆盖其他编辑。');
					const after = new Map((draft.entries || []).filter(function (entry) { return !String(entry.ref).startsWith("new:"); }).map(function (entry) { return [entry.ref, entry]; }));
					const operations = [];
					before.forEach(function (_entry, ref) { if (!after.has(ref)) operations.push({ op: "delete", ref: ref }); });
					(draft.entries || []).forEach(function (entry) {
						const patch = entryPatch(entry);
						if (String(entry.ref).startsWith("new:")) operations.push({ op: "add", entry: patch });
						else if (JSON.stringify(patch) !== JSON.stringify(entryPatch(before.get(entry.ref)))) operations.push({ op: "update", ref: entry.ref, patch: patch });
					});
					const update = { operations: operations };
					if (draft.displayName !== initial.displayName) update.name = draft.displayName;
					if (draft.description !== initial.description) update.description = draft.description;
					const result = await rpc("updateWorldBook", { source: props.record.source, update: update, revision: props.record.revision }, props.sessionId);
					if (editorLatest.current.draft === draft) { draftBase.current = result.view; setDraft(result.view); }
					else setError("保存期间新增的编辑已保留，请核对后再保存。");
					props.onSaved(result); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			const editorActions = React.useMemo(function () { return { update: updateEntry, remove: removeEntry }; }, []);
			function entryGroup(label, description, items) {
				return h("section", { className: "dsh-tavern-worldbook-group" },
					h("div", { className: "dsh-tavern-worldbook-group-head" }, h("b", null, label + " · " + items.length), h("span", null, description)),
					items.length ? items.map(function (item) {
						const cached = entryRows.current.get(item.entry.ref);
						if (cached && cached.entry === item.entry && cached.index === item.index && cached.format === initial.format) return cached.element;
						const element = createWorldBookEditorRow(item.entry, item.index, initial.format, editorActions.update, editorActions.remove);
						entryRows.current.set(item.entry.ref, { entry: item.entry, index: item.index, format: initial.format, element: element }); return element;
					}) : h("div", { className: "dsh-tavern-worldbook-empty" }, "暂无" + label)
				);
			}
			const [entrySort, setEntrySort] = React.useState("book");
            const entryGroups = React.useMemo(function () {
                const groups = groupWorldBookEditorEntries(draft.entries, query);
                for (const items of Object.values(groups)) {
                    if (entrySort === "title") items.sort((a,b) => String(a.entry.comment || a.entry.title || "").localeCompare(b.entry.comment || b.entry.title || "", "zh-CN"));
                    if (entrySort === "prompt") items.sort((a,b) => Number(b.entry.order || 0) - Number(a.entry.order || 0) || Number(a.entry.displayIndex || 0) - Number(b.entry.displayIndex || 0));
                }
                return groups;
            }, [draft.entries, query, entrySort]);
			const entryRefs = new Set(draft.entries.map(function (entry) { return entry.ref; }));
			entryRows.current.forEach(function (_value, key) { if (!entryRefs.has(key)) entryRows.current.delete(key); });
			return h("div", { className: "dsh-tavern-library" },
				h("div", { className: "dsh-tavern-status-head" }, h("button", { className: "dsh-tavern-btn", onClick: ()=>{if(worldbookDirty){setError("请先保存或放弃世界书编辑");return;}props.onBack()} }, "← 返回世界书库"), worldbookDirty?h("button",{className:"dsh-tavern-btn",disabled:busy,onClick:()=>{draftBase.current=initial;setDraft(initial);setError("")}},"放弃世界书编辑"):null, h("div", { className: "dsh-tavern-status-title" }, draft.displayName || "未命名世界书"), h("div", { className: "dsh-tavern-question-sub" }, props.record.source.kind === "card" ? "人物卡内置 · " + props.record.source.cardName : "独立世界书"), props.actions),
				h("div", { className: "dsh-tavern-worldbook-editor" },
					props.bindingPanel,
					h("div", { className: "dsh-tavern-card-field" }, h("label", null, "世界书名称"), h("input", { "aria-label": "世界书名称", value: draft.displayName || "", onChange: function (event) { setDraft(Object.assign({}, draft, { displayName: event.target.value })); } })),
					h("div", { className: "dsh-tavern-card-field" }, h("label", null, "说明"), h("textarea", { "aria-label": "说明", value: draft.description || "", onChange: function (event) { setDraft(Object.assign({}, draft, { description: event.target.value })); } })),
					h("div", { className: "dsh-tavern-worldbook-summary" }, draft.entries.length + " 个条目 · " + draft.entries.filter(function (entry) { return entry.enabled !== false; }).length + " 个启用。未知字段与 extensions 会原样保留；尚未实现的酒馆运行语义不会在这里伪装成已支持。"),
					(initial.diagnostics || []).map(function (item, index) { return h("div", { key: index, className: "dsh-tavern-dock-error" }, item.message); }),
					h("div", { className: "dsh-tavern-worldbook-head" }, h("span", { className: "dsh-tavern-worldbook-title" }, "条目"), h("button", { className: "dsh-tavern-worldbook-add", onClick: addEntry }, "＋ 新增条目")),
					h("div", { className: "dsh-tavern-card-field" }, h("label", null, "搜索条目"), h("input", { "aria-label": "搜索条目", type: "search", value: query, placeholder: "搜索标题、正文或触发词", onChange: function (event) { setQuery(event.target.value); } }), h("span", null, "匹配 " + (entryGroups.constant.length + entryGroups.dynamic.length) + " / " + draft.entries.length + " 条")),
					h("label", { className: "dsh-tavern-worldbook-sort" }, "条目排序", h("select", { value: entrySort, "aria-label": "条目排序", onChange: event => setEntrySort(event.target.value) },
                        h("option", { value: "book" }, "书内原序"), h("option", { value: "prompt" }, "玩法注入优先级"), h("option", { value: "title" }, "标题"))),
                    h(WorldbookResidentPreview, { entries: draft.entries }),
					entryGroup("常驻条目", "按启用状态与模板条件进入上下文", entryGroups.constant),
					entryGroup("非常驻条目", "按触发词匹配", entryGroups.dynamic),
					error ? h("div", { className: "dsh-card-error" }, error) : null,
					h("div", { className: "dsh-tavern-worldbook-editor-actions" }, h("button", { className: "dsh-card-primary", disabled: busy, onClick: save }, busy ? "保存中…" : "保存世界书"))
				)
			);
		}

		function WorldBookLibraryTab(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const [catalog, setCatalog] = React.useState(null);
            const [bookQuery,setBookQuery]=React.useState("");
			const [catalogWarning, setCatalogWarning] = React.useState("");
			const [record, setRecord] = React.useState(null);
			const [associations, setAssociations] = React.useState(null);
			const [selectedCardPath, setSelectedCardPath] = React.useState("");
			const [loading, setLoading] = React.useState(true);
			const [recordLoading, setRecordLoading] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const [bindingBusy, setBindingBusy] = React.useState(false);
			const [sortMode, setSortMode] = React.useState(function () {
				try { return normalizeWorldBookSort(window.localStorage.getItem(WORLD_BOOK_SORT_STORAGE_KEY)); }
				catch (_) { return "newest"; }
			});
			const [error, setError] = usePersistentError("世界书库");
			const detailDirty=React.useRef(false);
            const importInput = React.useRef(null);
			const bindingDisclosure = React.useRef(null);
			const refreshModule = React.useRef(null);
			const bookRequest = React.useRef(0), bookSession = React.useRef(props.scope.sessionId);
			bookSession.current = props.scope.sessionId;
			const requestedSource = props.tab && props.tab.meta && props.tab.meta.worldBookSource ? props.tab.meta.worldBookSource : null;
			const sessionMode = useTavernSessionMode(props.scope.sessionId);
			const h = React.createElement;
			refreshModule.current = React.useMemo(function () { return createWorldBookLibraryRefreshModule({
				load: function () { return rpcWithTimeout("listWorldBooks", { includeScopes: true }, props.scope.sessionId); },
				onValue: function (result) { setCatalog(result || { standalone: [], embedded: [] }); setCatalogWarning(worldBookCatalogDiagnostic(result)); },
				onError: function (err) { setError(String(err && err.message || err)); },
				onBusyChange: setLoading
			}); }, [props.scope.sessionId]);
			function refresh() {
				setError("");
				refreshModule.current.request();
				return refreshModule.current.whenIdle();
			}
			function load(source, discardConfirmed = false) {
				if (detailDirty.current && !discardConfirmed) { setError("请先保存或放弃世界书编辑，再打开其他世界书。"); return Promise.resolve(); }
				const request = ++bookRequest.current, session = props.scope.sessionId;
				if (!source) { setRecord(null); setAssociations(null); setSelectedCardPath(""); setRecordLoading(false); return Promise.resolve(); }
				setRecordLoading(true); setError("");
				return Promise.all([
					rpcWithTimeout("getWorldBook", { source: source }, props.scope.sessionId),
					rpcWithTimeout("getWorldBookAssociations", { source: source }, props.scope.sessionId)
				]).then(function (results) {
					if (request !== bookRequest.current || session !== bookSession.current) return;
					const relations = results[1] && results[1].associations ? results[1].associations : { cards: [], boundCards: [], conflict: false };
					setRecord(results[0]); setAssociations(relations);
					setSelectedCardPath((relations.cards || []).find(function (card) { return !card.bound; })?.path || "");
				}, function (err) {
					if (request !== bookRequest.current || session !== bookSession.current) return;
					setRecord(null); setAssociations(null); setSelectedCardPath(""); setError(String(err && err.message || err));
				}).finally(function () { if (request === bookRequest.current && session === bookSession.current) setRecordLoading(false); });
			}
			function reloadAssociations(source) {
				const request = bookRequest.current, session = props.scope.sessionId;
				return rpcWithTimeout("getWorldBookAssociations", { source: source }, props.scope.sessionId).then(function (result) {
					if (request !== bookRequest.current || session !== bookSession.current) return null;
					const relations = result && result.associations ? result.associations : { cards: [], boundCards: [], conflict: false };
					setAssociations(relations);
					setSelectedCardPath((relations.cards || []).find(function (card) { return !card.bound; })?.path || "");
					return relations;
				});
			}
			React.useEffect(function () {
				const module = refreshModule.current;
				refresh();
				function onData(event) { if (tavernDataChangeAffects(event, ["worldbooks", "cards"], "worldbooks")) refresh(); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () {
					window.removeEventListener("dsh-tavern-data-changed", onData);
					bookRequest.current += 1; module.dispose();
				};
			}, [props.scope.sessionId]);
			React.useEffect(function () { if (requestedSource) load(requestedSource); }, [JSON.stringify(requestedSource), props.tab?.meta?.worldBookRequest, props.scope.sessionId]);
			function clear() { bookRequest.current += 1; setRecordLoading(false); setRecord(null); setAssociations(null); setSelectedCardPath(""); props.ctx?.betterSidebar?.updateTab(props.tab?.id, { meta: null }); }
			function changeSortMode(value) {
				const next = normalizeWorldBookSort(value);
				setSortMode(next);
				try { window.localStorage.setItem(WORLD_BOOK_SORT_STORAGE_KEY, next); } catch (_) {}
			}
			async function importFile(file) { if (!file) return; setBusy(true); setError(""); try { const result = await rpc("importWorldBook", { payload: await parseTextResourceFile(file) }, props.scope.sessionId); await refresh(); await load({ kind: "standalone", path: result.worldBook.path }); notifyTavernDataChanged(["worldbooks"], "worldbooks"); } catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); } }
			async function rename() { if (!record || record.source.kind !== "standalone") return;if(detailDirty.current&&!(await askConfirm('重命名将放弃未保存的世界书草稿，继续？')))return; const current = record.source.path.split("/").pop(); const name = await askTavernText({ title: "重命名世界书文件", initialValue: current, maxLength: 120 }); if (name === null || name === current) return; setBusy(true); try { const result = await rpc("renameResource", { path: record.source.path, name: name }, props.scope.sessionId); await refresh(); await load({ kind: "standalone", path: result.resource.path }, true); } catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); } }
			async function remove(source, name) {
				if (busy || bindingBusy || !source) return;
				const detail = source.kind === "card" ? "将移除人物卡内的整本世界书，保留人物卡其他内容，并解除相关绑定。" : "工作版和原版都会删除，并解除相关绑定。";
				if (!(await askConfirm("删除世界书“" + name + "”吗？\n" + detail))) return;
				setBusy(true); setError("");
				try {
					await rpc("deleteWorldBook", { source: source, revision: record?.revision }, props.scope.sessionId);
					if (record) clear();
					await refresh(); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function exportFile() { if (!record) return; try { const result = await rpc("exportWorldBook", { source: record.source }, props.scope.sessionId); const item = result.worldBook; const blob = new Blob([JSON.stringify(item.document, null, 2)], { type: "application/json" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = (item.name || "世界书") + ".json"; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url); } catch (err) { setError(String(err && err.message || err)); } }
			async function bindCard() {
				if (!record || !selectedCardPath || !associations) return;
				const target = (associations.cards || []).find(function (card) { return card.path === selectedCardPath; });
				if (!target) return;
				setBindingBusy(true); setError("");
				try {
					await rpc("bindWorldBook", { cardPath: selectedCardPath, source: record.source }, props.scope.sessionId);
					await reloadAssociations(record.source); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
					if (bindingDisclosure.current) bindingDisclosure.current.open = false;
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBindingBusy(false); }
			}
			async function unbindCard(cardPath) {
				if (!record || !cardPath) return;
				setBindingBusy(true); setError("");
				try {
					await rpc("unbindWorldBook", { cardPath: cardPath, source: record.source }, props.scope.sessionId);
					await reloadAssociations(record.source); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBindingBusy(false); }
			}
			function bindingPanel() {
				if (!associations) return h("div", { className: "dsh-tavern-worldbook-note" }, "正在读取人物卡绑定关系…");
				const boundCards = associations.boundCards || [];
				const cards = (associations.cards || []).filter(function (card) { return !card.bound; });
				return h("section", { className: "dsh-tavern-worldbook-bindings", "aria-label": "人物卡绑定" },
					h("div", { className: "dsh-tavern-worldbook-bindings-head" }, h("span", null, "已绑定人物卡"), h("span", { className: "dsh-tavern-worldbook-bindings-count" }, String(boundCards.length))),
					boundCards.length ? h("ul", { className: "dsh-tavern-worldbook-bound-list" }, boundCards.map(function (card) {
						return h("li", { key: card.path, className: "dsh-tavern-worldbook-bound-card" },
							h("button", { type: "button", className: "dsh-tavern-worldbook-binding-link", onClick: () => {
                                if (detailDirty.current) { setError("请先保存或放弃世界书编辑，再打开绑定的人物卡。"); return; }
                                openManualResourceLibrary('cards', { cardPath: card.path });
                            } }, card.name || card.path),
							h("button", { type: "button", className: "dsh-tavern-worldbook-binding-link", "aria-label": "解绑「" + (card.name || card.path) + "」", disabled: bindingBusy, onClick: function () { unbindCard(card.path); } }, "解绑"));
					})) : h("p", { className: "dsh-tavern-worldbook-binding-empty" }, "尚未绑定人物卡"),
					cards.length ? h("details", { key: JSON.stringify(record.source), ref: bindingDisclosure, className: "dsh-tavern-worldbook-binding-add" },
						h("summary", null, "绑定其他人物卡"),
						h("div", { className: "dsh-tavern-worldbook-binding-form" },
							h("select", { "aria-label": "选择要绑定的人物卡", value: selectedCardPath, disabled: bindingBusy, onChange: function (event) { setSelectedCardPath(event.target.value); } }, cards.map(function (card) { return h("option", { key: card.path, value: card.path }, card.name || card.path); })),
							h("button", { type: "button", className: "dsh-tavern-worldbook-binding-confirm", disabled: bindingBusy || !selectedCardPath, onClick: bindCard }, bindingBusy ? "绑定中…" : "确认绑定")),
						h("p", { className: "dsh-tavern-worldbook-binding-hint" }, "同时绑定多本世界书时，请留意内容冲突。"))
						: h("p", { className: "dsh-tavern-worldbook-binding-empty" }, "所有人物卡均已绑定")
				);
			}
			if (recordLoading) return h("div", { className: "dsh-tavern-library" }, h("div", { className: "dsh-tavern-empty" }, "正在读取世界书…"));
			if (record) {
				const actions = h("div", { className: "dsh-tavern-library-head-actions" }, h("button", { className: "dsh-tavern-btn", onClick: exportFile }, "导出"), record.source.kind === "standalone" ? h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: rename }, "重命名文件") : null, h("button", { className: "dsh-tavern-btn", disabled: busy || bindingBusy, onClick: function () { remove(record.source, record.view.displayName); } }, "删除世界书"), error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null);
				return h(React.Fragment,null,h(GlobalWorldbookPicker,{sessionId:props.scope.sessionId}),['story','script'].includes(sessionMode)?h(GameWorldbookDetails,{sessionId:props.scope.sessionId}):null,h(WorldBookEditor, { record: record, onDirty:value=>{detailDirty.current=value;props.onDirty?.(value)}, sessionId: props.scope.sessionId, onBack: clear, actions: actions, bindingPanel: bindingPanel(), onSaved: function (result) { setRecord(result); refresh(); } }));
			}
			function row(item) { const source = item.kind === "card" ? { kind: "card", cardPath: item.cardPath } : { kind: "standalone", path: item.path }; const resourcePath = item.kind === "card" ? item.cardPath : item.path; return h("div", { key: resourcePath, className: "dsh-tavern-card-pick-wrap" }, h("button", { className: "dsh-tavern-library-card", disabled: busy, onClick: function () { load(source); } }, h("b", null, item.name), h("span", null, item.entryCount + " 条 · " + item.enabledCount + " 条启用" + (item.diagnostics ? " · " + item.diagnostics + " 个诊断" : "")), item.cardName ? h("span", null, "来自人物卡：" + item.cardName) : null), sessionMode === "card" ? h("button", { className: "dsh-tavern-resource-at", title: "在对话中引用", onClick: function () { props.appendMention("worldbook", resourcePath, item.name); } }, "在对话中引用") : null); }
			function group(title, items) { items=items.filter(item=>(item.name+' '+(item.cardName||'')).toLocaleLowerCase().includes(bookQuery.trim().toLocaleLowerCase()));return h("section", { key: title, className: "dsh-tavern-resource-group" }, h("div", { className: "dsh-tavern-resource-group-title" }, h("span", null, title + " · " + items.length)), items.length ? items.map(row) : h("div", { className: "dsh-tavern-status-empty" }, "暂无")); }
			return h("div", { className: "dsh-tavern-library" }, h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "世界书库"), h("div", { className: "dsh-tavern-question-sub" }, "独立世界书与人物卡内置世界书共用编辑界面"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { importInput.current && importInput.current.click(); } }, "导入世界书"), h("input", { ref: importInput, type: "file", accept: ".json,application/json", style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; importFile(file); event.target.value = ""; } })), h("div", { className: "dsh-tavern-resource-body" },h(GlobalWorldbookPicker,{sessionId:props.scope.sessionId}),['story','script'].includes(sessionMode)?h(GameWorldbookDetails,{sessionId:props.scope.sessionId}):null,h("input",{type:"search","aria-label":"搜索要编辑的世界书",placeholder:"搜索要查看或编辑的世界书…",value:bookQuery,onChange:e=>setBookQuery(e.target.value)}),
				h("div", { className: "dsh-tavern-worldbook-note" }, "常驻条目随人物卡进入稳定前缀；非常驻条目按关键词确定性匹配，每轮上限按玩法设置，实际注入后冷却 10 个剧情回合。世界书不再调用后台 Agent。尚未支持的酒馆字段仍会原样保留。"),
				h("label", { className: "dsh-tavern-worldbook-sort" },
					h("span", { className: "dsh-tavern-worldbook-sort-icon", "aria-hidden": "true" }, "↕"),
					h("span", { className: "dsh-tavern-worldbook-sort-label" }, "排序"),
					h("span", { className: "dsh-tavern-worldbook-sort-control" },
						h("select", { value: sortMode, "aria-label": "世界书排序方式", onChange: function (event) { changeSortMode(event.target.value); } },
							h("option", { value: "az" }, "A-Z"),
							h("option", { value: "za" }, "Z-A"),
							h("option", { value: "newest" }, "最新"),
							h("option", { value: "oldest" }, "最旧"),
							h("option", { value: "recent" }, "最近")),
						h("span", { className: "dsh-tavern-worldbook-sort-chevron", "aria-hidden": "true" }, "⌄"))),
				loading && !catalog ? h("div", { className: "dsh-tavern-empty" }, "正在读取世界书…") : null,
				error ? h("div", { className: "dsh-tavern-dock-error" }, error, h("button", { className: "dsh-tavern-btn", onClick: refresh }, "重新读取")) : null,
				catalogWarning ? h("div", { className: "dsh-tavern-dock-error" }, catalogWarning) : null,
				catalog ? worldbookLibraryGroups(catalog, sortMode).map(({ title, items }) => group(title, items)) : null));
		}
		function register(input) {
			const ctx = input.ctx;
			const appendMention = input.appendMention;
			return ctx.effect(() => ctx.betterSidebar.registerTab({
				id: "dsh-tavern:worldbooks",
                createTab: createTavernVisibleSidebarTab('dsh-tavern:worldbooks','世界书库'),
				title: "世界书库",
				order: 6,
				single: true,
				component: function (props) { return React.createElement(WorldBookLibraryTab, Object.assign({}, props, { appendMention: function (kind, path, label) { appendMention(props.scope.sessionId, kind, path, label); } })); }
			}), "dsh-tavern: Better Sidebar worldbook library tab");
		}
		return Object.freeze({ register: register, Library: WorldBookLibraryTab, Editor: WorldBookEditor });
		}
		const worldBookLibraryFeature = createWorldBookLibraryFeatureModule();

		function createCardLibraryFeatureModule() {
		function CardLibraryTab(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const [cards, setCards] = React.useState([]);
			const [selectedPath, setSelectedPath] = React.useState("");
			const [card, setCard] = React.useState(null);
			const [loading, setLoading] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const cardBatch = useCardBatchDeletion(cards, busy, setBusy, refreshCards, props.archiveSession);
			const [error, setError] = usePersistentError("人物卡库");
            const organization = useCardOrganization(cards,busy,refreshCards,setError,cardBatch);
			const importInput = React.useRef(null);
			const [importStatus, setImportStatus] = React.useState("");
			const importing = React.useRef(false);
			const cardRequest = React.useRef(0);
			const cardsRequest = React.useRef(0), selectedCardRef = React.useRef(selectedPath);
			selectedCardRef.current = selectedPath;
			const visibleRef = React.useRef(Boolean(props.visible));
			const refreshModule = React.useRef(null);
			visibleRef.current = Boolean(props.visible);
			if (!refreshModule.current) refreshModule.current = createCardLibraryRefreshModule();
			const sessionMode = useTavernSessionMode(props.scope.sessionId);
			const requestedPath = props.tab && props.tab.meta && typeof props.tab.meta.cardPath === "string" ? props.tab.meta.cardPath : "";
			function refreshCards() {
				const request = ++cardsRequest.current;
				return rpcWithTimeout("listCards", {}).then(function (result) { if (request !== cardsRequest.current || !visibleRef.current) return null; setCards(result.cards || []); setError(""); return result.cards || []; }, function (err) { if (request === cardsRequest.current && visibleRef.current) setError(String(err && err.message || err)); return null; });
			}
			function loadCard(path) {
				if (!path) { cardRequest.current += 1; selectedCardRef.current = ""; setSelectedPath(""); setCard(null); setLoading(false); return Promise.resolve(); }
				if (path !== selectedCardRef.current) refreshModule.current.dispose();
				return refreshModule.current.load(path, function () {
					const request = ++cardRequest.current;
					if (path !== selectedCardRef.current) setCard(null);
					selectedCardRef.current = path; setSelectedPath(path); setLoading(true); setError("");
					return rpcWithTimeout("getCard", { path: path }).then(function (result) {
						if (request !== cardRequest.current) return;
						const next = result.card || null;
						setCard(function (current) { return JSON.stringify(current) === JSON.stringify(next) ? current : next; });
					}, function (err) {
						if (request !== cardRequest.current) return;
						setError(String(err && err.message || err)); setCard(null);
					}).finally(function () { if (request === cardRequest.current) setLoading(false); });
				});
			}
			React.useEffect(function () {
				if (!props.visible) return function () { cardRequest.current += 1; cardsRequest.current += 1; refreshModule.current.dispose(); };
				refreshCards();
				function onData(event) {
					if (!tavernDataChangeAffects(event, ["cards"], "cards")) return;
					refreshCards().then(function (items) {
						const path = selectedCardRef.current;
						if (!items || !path) return;
						if (!items.some(function (item) { return item.path === path; })) { loadCard(""); return; }
						loadCard(path);
					});
				}
				function onActivate() { refreshModule.current.activate(function () { if (selectedCardRef.current) loadCard(selectedCardRef.current); else refreshCards(); }); }
				function warmed(event) {
					cardsRequest.current++;setCards(event.detail);setError("");
					const selected=selectedCardRef.current;
					if(selected)loadCard(event.detail.some(card=>card.path===selected)?selected:"");
				}
				window.addEventListener("dsh-tavern-warmed-cards",warmed);
				function onVisibility() { if (document.visibilityState === "visible") onActivate(); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				window.addEventListener("focus", onActivate);
				document.addEventListener("visibilitychange", onVisibility);
				return function () {
					window.removeEventListener("dsh-tavern-warmed-cards",warmed);
					window.removeEventListener("dsh-tavern-data-changed", onData);
					window.removeEventListener("focus", onActivate);
					document.removeEventListener("visibilitychange", onVisibility);
					cardRequest.current += 1; cardsRequest.current += 1;
					refreshModule.current.dispose();
				};
			}, [props.visible, props.scope.sessionId]);
			React.useEffect(function () {
				if (props.visible && requestedPath && requestedPath !== selectedPath) loadCard(requestedPath);
			}, [requestedPath, selectedPath, props.visible]);
			function clearCard() {
				cardRequest.current += 1;
				selectedCardRef.current = "";
				setSelectedPath("");
				setCard(null);
				setLoading(false);
				props.ctx.betterSidebar.updateTab(props.tab.id, { meta: null });
			}
			async function onArchiveChanged(result) {
                if (result.removed) clearCard();
                await refreshCards();
                if (!result.removed) await loadCard(result.card.path);
                notifyTavernDataChanged(["cards"], "cards");
            }
			async function importCardFiles(files) {
				if (!files.length || busy || importing.current) return;
				importing.current = true;
				setBusy(true); setError("");
				let imported = 0;
				let lastPath = "";
				const failures = [];
				const warnings = [];
				try {
					const choice=await askConfirm('导入以下人物卡：\n'+files.map(file=>file.name).join('\n'),{resourceImport:true});if(!choice)return;
					for (let index = 0; index < files.length; index++) {
						const file = files[index];
						setImportStatus("正在导入 " + (index + 1) + "/" + files.length + "：" + file.name);
						try {
							const result = await rpc("importCard", { payload: await parseCardFile(file),...choice });
							warnings.push(...tavernImportWarnings(result).map(message=>file.name+'：'+message));
							imported += 1; lastPath = result.card.path;
						} catch (err) { failures.push(file.name + "：" + String(err && err.message || err)); }
					}
					setImportStatus("已导入 " + imported + " 张" + (failures.length ? "，" + failures.length + " 张失败" : "") + (warnings.length ? '\n导入提示：\n'+warnings.join('\n') : ''));
					if (failures.length) setError(failures.join("\n"));
					if (imported) {
						notifyTavernDataChanged(["cards"], "cards");
						await refreshCards();
						if (files.length === 1) await loadCard(lastPath);
					}
				} catch (err) { setError(failures.concat("刷新人物卡库失败：" + String(err && err.message || err)).join("\n")); }
				finally { importing.current = false; setBusy(false); }
			}
			async function renameCard() {
				if (!card) return;
				const current = card.path.split("/").pop();
				const name = await askTavernText({ title: "重命名人物卡文件", initialValue: current, maxLength: 120 });
				if (name === null || name === current) return;
				setBusy(true); setError("");
				try { const result = await rpc("renameResource", { path: card.path, name: name }); await refreshCards(); await loadCard(result.resource.path); notifyTavernDataChanged(["cards", "sessions"], "cards"); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function deleteCardFile() {
				if (!card || !(await askConfirm("从人物卡库删除“" + card.name + "”吗？\n人物卡工作版和原版都会删除，已有对话默认保留（有游玩记录时会再询问是否一起删除）。"))) return;
				let chats;
				try { chats = props.archiveSession ? await askTavernCardChatRemoval([card.path], askConfirm) : []; }
				catch (err) { setError("读取游玩记录失败，未删除人物卡：" + String(err && err.message || err)); return; }
				setBusy(true); setError("");
				try {
					await rpc("deleteCard", { path: card.path });
					const chatRemoval = chats.length ? await removeTavernCardChats(chats, [{ path: card.path, ok: true }], props.archiveSession) : { notice: "", sessionIds: [] };
					if (chatRemoval.sessionIds.length) announceTavernChatsRemoved(chatRemoval.sessionIds);
					setSelectedPath(""); setCard(null); await refreshCards(); notifyTavernDataChanged(["cards", "sessions"], "cards");
					if (chatRemoval.notice.indexOf("失败") >= 0) setError(chatRemoval.notice);
				}
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function exportCardFile() {
				if (!card) return;
				try {
					const result = await rpc("exportCard", { path: card.path });
					const blob = new Blob([JSON.stringify(result.document, null, 2)], { type: "application/json" });
					const url = URL.createObjectURL(blob); const link = document.createElement("a");
					link.href = url; link.download = (card.name || "人物卡") + ".json"; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
				} catch (err) { setError(String(err && err.message || err)); }
			}
			const h = React.createElement;
			if (selectedPath) {
				if (!card) return h("div", { className: "dsh-tavern-library" }, h("div", { className: "dsh-tavern-status-head" }, h("button", { className: "dsh-tavern-btn", onClick: clearCard }, "← 返回人物卡库")), loading ? h("div", { className: "dsh-tavern-empty" }, "正在读取人物卡…") : error ? h("div", { className: "dsh-tavern-dock-error" }, error, h("button", { className: "dsh-tavern-btn", onClick: function () { loadCard(selectedPath); } }, "重新读取")) : h("div", { className: "dsh-tavern-empty" }, "人物卡读取失败", h("button", { className: "dsh-tavern-btn", onClick: function () { loadCard(selectedPath); } }, "重新读取")));
				return h(CardFieldsPanel, { view: { card: card }, onDirty:props.onDirty, library: true, busy: busy, onBack: clearCard, onAttach: sessionMode === "card" ? function () { props.appendMention(card.path, card.name); } : null, onOpenWorldBook: props.openWorldBook, onRename: renameCard, onArchiveChanged, onExport: exportCardFile, onDelete: deleteCardFile, onSaved: function (saved) { setCard(Object.assign({}, saved, { path: selectedPath })); refreshCards(); } });
			}
			const visible = organization.visible;
			return h("div", { className: "dsh-tavern-library" },
				h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "人物卡库"), h("div", { className: "dsh-tavern-question-sub" }, cards.length + " 张人物卡"), h("div", { className: "dsh-tavern-library-head-actions" }, h(CardArchiveButton, { onChanged: onArchiveChanged, disabled: busy }), h(MobileCardImportButton, { inputRef: importInput, disabled: busy, onImported: async function (imported) { await refreshCards(); await loadCard(imported.path); notifyTavernDataChanged(["cards"], "cards"); } }), h("input", { ref: importInput, type: "file", multiple: true, accept: ".png,.json", style: { display: "none" }, onChange: function (event) { const files = Array.from(event.target.files || []); importCardFiles(files); event.target.value = ""; } }))),
				h("div", { className: "dsh-tavern-question-sub dsh-tavern-card-import-hint", role: "status" }, importStatus || "支持多选 PNG、JSON 人物卡一起导入"),
				organization.toolbar(),
				h("div", { className: "dsh-tavern-resource-body" }, error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null, visible.length ? h("div",{className:organization.gallery?"dsh-gallery-grid":"dsh-gallery-list"},visible.map(function (item) { return h("div", { key: item.path, className: "dsh-tavern-library-card-row" },
					cardBatch.checkbox(item), !cardBatch.managing ? organization.rowTools(item) : null,
					h("button", { className: "dsh-tavern-library-card" + (item.hasImage ? " with-image" : "") + (cardBatch.managing && cardBatch.isSelected(item.path) ? " selected" : ""), disabled: busy, onClick: function () { if (cardBatch.managing) cardBatch.toggle(item.path); else loadCard(item.path); } }, h(TavernCardListContent, { card: item, detail: item.path.split("/").pop(), extra: item.script ? "已绑定剧本：" + item.script.title : "" })),
					sessionMode === "card" && !cardBatch.managing ? h("button", { className: "dsh-tavern-resource-at", title: "在对话中引用", onClick: function () { props.appendMention(item.path, item.name); } }, "在对话中引用") : null
				); })) : h("div", { className: "dsh-tavern-empty" }, cards.length ? "没有匹配的人物卡" : "还没有人物卡") )
			);
		}

		function CardFieldsPanel(props) {
            const fieldId = React.useId();
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const [draft, setDraft] = React.useState({});
            const [savedDraft,setSavedDraft]=React.useState('{}');
            const draftPath=React.useRef('');
            const cardDirty=Object.keys(draft).length>0&&JSON.stringify(draft)!==savedDraft;
            React.useEffect(()=>{props.onDirty?.(cardDirty);return()=>props.onDirty?.(false)},[cardDirty]);
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = usePersistentError("人物卡详情");
			const [script, setScript] = React.useState(null);
			const [availableResources, setAvailableResources] = React.useState([]);
			const [scriptCatalogLoaded, setScriptCatalogLoaded] = React.useState(false);
			const [scriptCatalogLoading, setScriptCatalogLoading] = React.useState(false);
			const [selectedScriptPath, setSelectedScriptPath] = React.useState("");
			const [scriptBusy, setScriptBusy] = React.useState(false);
			const [scriptError, setScriptError] = usePersistentError("剧本管理");
			const [worldBookBinding, setWorldBookBinding] = React.useState(null);
			const [availableWorldBooks, setAvailableWorldBooks] = React.useState([]);
			const [worldBookCatalogLoaded, setWorldBookCatalogLoaded] = React.useState(false);
			const [worldBookCatalogLoading, setWorldBookCatalogLoading] = React.useState(false);
			const [worldBookCatalogWarning, setWorldBookCatalogWarning] = React.useState("");
			const [selectedWorldBook, setSelectedWorldBook] = React.useState("");
			const [addingWorldBook, setAddingWorldBook] = React.useState(false);
			const [worldBookBusy, setWorldBookBusy] = React.useState(false);
			const [worldBookError, setWorldBookError] = usePersistentError("世界书绑定");
			const scriptFileRef = React.useRef(null);
			const worldBookDetailsRef = React.useRef(null);
			const worldBookCatalogRequestRef = React.useRef(null);
			const cardPath = props.view.card.path;
			function call(method, args) { return rpc(method, args); }
			function worldBookChoiceValue(item) {
				if (!item) return "";
				return item.kind === "card" ? "card:" + item.cardPath : "standalone:" + item.path;
			}
			function worldBookChoiceSource(value) {
				if (value.indexOf("card:") === 0) return { kind: "card", cardPath: value.slice(5) };
				if (value.indexOf("standalone:") === 0) return { kind: "standalone", path: value.slice(11) };
				return null;
			}
			function loadScript() {
				if (!cardPath) return;
				call("getScriptInfo", { path: cardPath }).then(function (result) {
					const currentScript = result.script || null;
					setScript(currentScript);
					setSelectedScriptPath(currentScript ? currentScript.path : "");
					setScriptError("");
				}, function (err) { setScriptError(String(err && err.message || err)); });
			}
			function loadScriptCatalog() {
				if (!cardPath || scriptCatalogLoaded || scriptCatalogLoading) return;
				setScriptCatalogLoading(true);
				call("listResources").then(function (result) {
					setAvailableResources(result.resources || []);
					setScriptCatalogLoaded(true);
					setScriptError("");
				}, function (err) { setScriptError(String(err && err.message || err)); })
					.finally(function () { setScriptCatalogLoading(false); });
			}
			function loadWorldBookBinding() {
				if (!cardPath) return;
				call("getWorldBookBinding", { cardPath: cardPath }).then(function (result) {
					const binding = result.binding || { kind: "none", source: null, name: "" };
					setWorldBookBinding(binding);
					setSelectedWorldBook(""); setAddingWorldBook(false);
					setWorldBookError("");
				}, function (err) { setWorldBookError(String(err && err.message || err)); });
			}
			function loadWorldBookCatalog(force) {
				if (!cardPath || (!force && worldBookCatalogLoaded)) return Promise.resolve();
				if (worldBookCatalogRequestRef.current) return worldBookCatalogRequestRef.current;
				setWorldBookError("");
				setWorldBookCatalogLoading(true);
				const request = rpcWithTimeout("listWorldBooks", {}).then(function (result) {
					setAvailableWorldBooks((result.standalone || []).concat(result.embedded || []));
					setWorldBookCatalogLoaded(true);
					setWorldBookCatalogWarning(worldBookCatalogDiagnostic(result));
					setWorldBookError("");
				}, function (err) { setWorldBookError(String(err && err.message || err)); })
					.finally(function () {
						if (worldBookCatalogRequestRef.current !== request) return;
						worldBookCatalogRequestRef.current = null;
						setWorldBookCatalogLoading(false);
					});
				worldBookCatalogRequestRef.current = request;
				return request;
			}
			React.useEffect(function () {
				const card = props.view.card;
				const nextDraft={
					name: card.name || "", tags: (card.tags || []).join(", "), description: card.description || "", personality: card.personality || "", scenario: card.scenario || "",
					first_mes: card.first_mes || "", alternate_greetings: (card.alternate_greetings || []).join("\n---\n"), mes_example: card.mes_example || "", system_prompt: card.system_prompt || "",
					post_history_instructions: card.post_history_instructions || "", creator_notes: card.creator_notes || ""
				};if(cardDirty&&draftPath.current===card.path){if(JSON.stringify(nextDraft)!==savedDraft)setError('人物卡已在别处修改，未保存草稿已保留；保存时只提交你修改的字段。');return;}draftPath.current=card.path;setDraft(nextDraft);setSavedDraft(JSON.stringify(nextDraft));
			}, [props.view.card]);
			React.useEffect(function () {
				setAvailableResources([]); setScriptCatalogLoaded(false); setScriptCatalogLoading(false);
				setAvailableWorldBooks([]); setWorldBookCatalogLoaded(false); setWorldBookCatalogLoading(false);
				setWorldBookCatalogWarning("");
				loadScript();
				loadWorldBookBinding();
			}, [cardPath]);
			React.useEffect(function () {
				function onWorldBookDataChanged(event) {
					if (!tavernDataChangeAffects(event, ["worldbooks", "cards"])) return;
					loadWorldBookBinding();
					setAvailableWorldBooks([]);
					setWorldBookCatalogLoaded(false);
					if (worldBookDetailsRef.current && worldBookDetailsRef.current.open) loadWorldBookCatalog(true);
				}
				window.addEventListener("dsh-tavern-data-changed", onWorldBookDataChanged);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onWorldBookDataChanged); };
			}, [cardPath]);
			function field(name, value) { setDraft(Object.assign({}, draft, { [name]: value })); }
			async function restoreOriginal() {
				if (busy || cardDirty || !cardPath) return;
				setBusy(true); setError("");
				try {
					const result = await confirmTavernAction({action:"card-restore",path:cardPath}, {rpc:call,confirm:async message => (await askConfirm(message))});
					if (result) { props.onSaved(result.card); notifyTavernDataChanged(["cards","sessions"],"cards"); }
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function save() {
				setBusy(true); setError("");
				try {
					const next = Object.assign({}, draft, { tags: draft.tags.split(/[,，]/).map(function (x) { return x.trim(); }).filter(Boolean), alternate_greetings: draft.alternate_greetings.split(/\n---+\n/).map(function (x) { return x.trim(); }).filter(Boolean) });
					const source = props.view.card || {};
					const baseline = {
						name: source.name || "", tags: source.tags || [], description: source.description || "", personality: source.personality || "", scenario: source.scenario || "",
						first_mes: source.first_mes || "", alternate_greetings: source.alternate_greetings || [], mes_example: source.mes_example || "", system_prompt: source.system_prompt || "",
						post_history_instructions: source.post_history_instructions || "", creator_notes: source.creator_notes || ""
					};
					const patch = {};
					const prior=JSON.parse(savedDraft),convert=(key,value)=>key==='tags'?String(value||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean):key==='alternate_greetings'?String(value||'').split(/\n---+\n/).map(x=>x.trim()).filter(Boolean):value;
					Object.keys(next).forEach(function (key) { if (JSON.stringify(draft[key])===JSON.stringify(prior[key]))return;const old=convert(key,prior[key]);if(JSON.stringify(baseline[key])!==JSON.stringify(old)&&JSON.stringify(next[key])!==JSON.stringify(baseline[key]))throw Error('字段 '+key+' 已在别处修改，草稿已保留，请先核对。');patch[key]=next[key]; });
					const res = await call("updateCard", { path: cardPath, patch: patch });
					setSavedDraft(JSON.stringify(draft));
					props.onSaved(res.card);
					notifyTavernDataChanged(["cards", "sessions"], "cards");
				} catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
			}
			async function importScriptFile(file) {
				if (!cardPath || !file) return;
				setScriptBusy(true); setScriptError("");
				try {
					const res = await call("importScript", { cardPath: cardPath, payload: await parseTextResourceFile(file) });
					setScript(res.script || null);
					setSelectedScriptPath(res.script ? res.script.path : "");
					notifyTavernDataChanged(["scripts", "cards"], "cards");
					loadScript();
				} catch (err) { setScriptError(String(err && err.message || err)); }
				finally { setScriptBusy(false); }
			}
			async function bindSelectedScript() {
				if (!cardPath || !selectedScriptPath) return;
				setScriptBusy(true); setScriptError("");
				try {
					const res = await call("bindScript", { cardPath: cardPath, path: selectedScriptPath });
					setScript(res.script || null);
					notifyTavernDataChanged(["scripts", "cards"], "cards");
				} catch (err) { setScriptError(String(err && err.message || err)); }
				finally { setScriptBusy(false); }
			}
			async function deleteScript() {
				if (!script || !(await askConfirm("解除剧本《" + (script.title || "未命名") + "》绑定？\n已有剧本会话保留，新会话将按自由故事推进。"))) return;
				setScriptBusy(true); setScriptError("");
				try {
					await call("deleteScript", { cardPath: cardPath });
					setScript(null);
					setSelectedScriptPath("");
					notifyTavernDataChanged(["scripts", "cards"], "cards");
				} catch (err) { setScriptError(String(err && err.message || err)); }
				finally { setScriptBusy(false); }
			}
			async function bindSelectedWorldBook() {
				if (!cardPath || !selectedWorldBook) return;
				setWorldBookBusy(true); setWorldBookError("");
				try {
					const source = worldBookChoiceSource(selectedWorldBook);
					if (!source) throw new Error("请选择世界书");
					const result = await call("bindWorldBook", { cardPath: cardPath, source: source });
					setWorldBookBinding(result.binding || null); setSelectedWorldBook(""); setAddingWorldBook(false);
					notifyTavernDataChanged(["worldbooks", "cards"], "cards");
				} catch (err) { setWorldBookError(String(err && err.message || err)); }
				finally { setWorldBookBusy(false); }
			}
			async function unbindWorldBook(source) {
				if (!cardPath) return;
				setWorldBookBusy(true); setWorldBookError("");
				try {
					const result = await call("unbindWorldBook", { cardPath: cardPath, source: source });
					setWorldBookBinding(result.binding || null); setSelectedWorldBook(""); setAddingWorldBook(false);
					notifyTavernDataChanged(["worldbooks", "cards"], "cards");
				} catch (err) { setWorldBookError(String(err && err.message || err)); }
				finally { setWorldBookBusy(false); }
			}
			async function moveWorldBook(index, direction) {
				const sources = boundWorldBooks.map(function (book) { return book.source; });
				const target = index + direction;
				if (target < 0 || target >= sources.length) return;
				[sources[index], sources[target]] = [sources[target], sources[index]];
				setWorldBookBusy(true); setWorldBookError("");
				try {
					const result = await call("setWorldBookBindings", { cardPath: cardPath, sources: sources });
					setWorldBookBinding(result.binding);
					notifyTavernDataChanged(["worldbooks", "cards"], "cards");
				} catch (err) { setWorldBookError(String(err && err.message || err)); }
				finally { setWorldBookBusy(false); }
			}
			function F(name, label, large) { return React.createElement("div", { className: "dsh-tavern-card-field" }, React.createElement("label", { htmlFor: fieldId + "-" + name }, label), name === "name" || name === "tags" ? React.createElement("input", { id: fieldId + "-" + name, "aria-describedby": error?fieldId+"-error":undefined, value: draft[name] || "", onChange: function (e) { field(name, e.target.value); } }) : React.createElement("textarea", { id: fieldId + "-" + name, "aria-describedby": error?fieldId+"-error":undefined, className: large ? "large" : "", value: draft[name] || "", onChange: function (e) { field(name, e.target.value); } })); }
			const h = React.createElement;
			const cardExtensions = props.view.card.extensions || {};
			const cardRegexScripts = cardExtensions.regexScripts || [];
			const helperScripts = cardExtensions.helperScripts || [];
			const mvuResources = cardExtensions.mvuResources || [];
			const otherExtensions = cardExtensions.otherExtensions || [];
			const extensionCount = Number(cardExtensions.extensionCount) || 0;
			function extensionSectionTitle(title, count) {
				return count ? h("div", { className: "dsh-tavern-preset-section-title" }, title + " · " + count) : null;
			}
			function extensionTags(items) {
				return h("span", { className: "dsh-tavern-prompt-tags" }, items.filter(Boolean).map(function (item, index) { return h("span", { key: index, className: "dsh-tavern-prompt-tag" }, item); }));
			}
			function regexExtensionRow(item, index) {
				const placement = item.placement && item.placement.length ? item.placement.join(", ") : "未设置";
				const snippet = String(item.findRegex || "").replace(/\s+/g, " ").trim() || "空查找规则";
				const metadata = [
					"placement: [" + placement + "]", "promptOnly: " + Boolean(item.promptOnly), "markdownOnly: " + Boolean(item.markdownOnly),
					"runOnEdit: " + Boolean(item.runOnEdit), "substituteRegex: " + String(item.substituteRegex === null ? "null" : item.substituteRegex),
					"minDepth: " + String(item.minDepth === null ? "null" : item.minDepth), "maxDepth: " + String(item.maxDepth === null ? "null" : item.maxDepth),
					"trimStrings: " + JSON.stringify(item.trimStrings || [])
				].join("\n");
				return h("details", { key: item.ref || item.id || index, className: "dsh-tavern-prompt-row role-regex" },
					h("summary", { className: "dsh-tavern-prompt-head" },
						h("span", { className: "dsh-tavern-prompt-role" }, "REGEX"),
						h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.name), h("span", null, snippet), extensionTags(["位置 " + placement, item.promptOnly ? "仅提示词" : "", item.markdownOnly ? "仅 Markdown" : "", item.runOnEdit ? "编辑时运行" : ""])),
						h("span", { className: "dsh-tavern-prompt-state" + (item.enabled ? "" : " off") }, item.enabled ? "已启用" : "已关闭")
					),
					h("div", { className: "dsh-tavern-regex-body" },
						h("div", { className: "dsh-tavern-regex-label" }, "查找正则"), h("pre", { className: "dsh-tavern-regex-code" }, item.findRegex || "（空）"),
						h("div", { className: "dsh-tavern-regex-label" }, "替换内容"), h("pre", { className: "dsh-tavern-regex-code" }, item.replaceString || "（空）"),
						h("div", { className: "dsh-tavern-regex-meta" }, metadata)
					)
				);
			}
			function helperScriptRow(item, index) {
				const snippet = String(item.content || "").replace(/\s+/g, " ").trim() || "空脚本";
				return h("details", { key: item.ref || item.id || index, className: "dsh-tavern-prompt-row role-script" },
					h("summary", { className: "dsh-tavern-prompt-head" },
						h("span", { className: "dsh-tavern-prompt-role" }, "SCRIPT"),
						h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.name), h("span", null, snippet), extensionTags([item.type, item.buttonCount ? item.buttonCount + " 个按钮" : "", item.chars + " 字"])),
						h("span", { className: "dsh-tavern-prompt-state" + (item.enabled ? "" : " off") }, item.enabled ? "已启用" : "已关闭")
					),
					h("div", { className: "dsh-tavern-regex-body" },
						h("div", { className: "dsh-tavern-regex-label" }, "脚本内容"), h("pre", { className: "dsh-tavern-regex-code" }, item.content || "（空）"),
						item.dataText ? h("div", null, h("div", { className: "dsh-tavern-regex-label" }, "脚本配置"), h("pre", { className: "dsh-tavern-regex-code" }, item.dataText)) : null,
						item.info ? h("div", null, h("div", { className: "dsh-tavern-regex-label" }, "说明"), h("pre", { className: "dsh-tavern-regex-code" }, item.info)) : null,
						item.exportWith !== null ? h("div", { className: "dsh-tavern-regex-meta" }, "export_with: " + JSON.stringify(item.exportWith)) : null
					)
				);
			}
			function otherExtensionRow(item, index) {
				return h("details", { key: item.ref || item.name || index, className: "dsh-tavern-prompt-row role-extension" },
					h("summary", { className: "dsh-tavern-prompt-head" }, h("span", { className: "dsh-tavern-prompt-role" }, "EXT"), h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.name), h("span", null, item.type + " · " + item.chars + " 字")), h("span", { className: "dsh-tavern-mvu-state" }, "只读")),
					h("pre", { className: "dsh-tavern-prompt-content" }, item.text || "（空）")
				);
			}
			const extensionPanel = h("div", { className: "dsh-tavern-card-extensions" },
				h("div", { className: "dsh-tavern-extension-note" }, "这里只读取人物卡工作区中的完整扩展数据，不执行任何卡内脚本。MVU 按名称和内容识别，用于帮助定位相关资源，不代表已经完整解析其运行逻辑。"),
				extensionSectionTitle("正则脚本", cardRegexScripts.length), cardRegexScripts.map(regexExtensionRow),
				extensionSectionTitle("Tavern Helper 脚本", helperScripts.length), helperScripts.map(helperScriptRow),
				extensionSectionTitle("MVU 相关资源", mvuResources.length),
				mvuResources.length ? h("div", { className: "dsh-tavern-mvu-list" }, mvuResources.map(function (item, index) { return h("div", { key: item.ref || index, className: "dsh-tavern-mvu-row" }, h("span", { className: "dsh-tavern-mvu-kind" }, item.kindLabel), h("span", { className: "dsh-tavern-mvu-name", title: item.name }, item.name), h("span", { className: "dsh-tavern-mvu-state" }, item.enabled ? "已启用" : "已关闭")); })) : null,
				extensionSectionTitle("其他扩展", otherExtensions.length), otherExtensions.map(otherExtensionRow),
				extensionCount === 0 && mvuResources.length === 0 ? h("div", { className: "dsh-tavern-worldbook-empty" }, "这张人物卡没有可展示的扩展内容") : null
			);
			const selectableResources = availableResources.filter(function (item) { return !Array.isArray(item.boundCards) || item.boundCards.length === 0 || item.boundCards.some(function (boundCard) { return boundCard.path === cardPath; }); });
			const scriptPanel = h("div", { className: "dsh-tavern-script-row" },
				h("div", { className: "dsh-tavern-script-info" }, script ? h("span", null, h("b", null, "当前剧本："), script.title + " · " + script.chunkCount + " 块 · " + script.sourceChars + " 字") : h("span", null, "未绑定剧本；游玩时按自由故事推进")),
				h("select", { value: selectedScriptPath, disabled: scriptBusy || scriptCatalogLoading || !scriptCatalogLoaded || !selectableResources.length, onChange: function (event) { setSelectedScriptPath(event.target.value); } }, h("option", { value: "" }, scriptCatalogLoading ? "正在读取剧本库…" : "选择已有剧本"), selectableResources.map(function (item) { return h("option", { key: item.path, value: item.path }, item.title); })),
				h("button", { className: script ? "dsh-tavern-script-file" : "dsh-tavern-script-primary", disabled: scriptBusy || !selectedScriptPath || !!(script && script.path === selectedScriptPath), onClick: bindSelectedScript }, script ? "更换绑定" : "绑定"),
				h("input", { ref: scriptFileRef, type: "file", accept: ".txt,.md,.epub,text/plain,text/markdown,application/epub+zip", style: { display: "none" }, onChange: function (e) { const f = e.target.files && e.target.files[0]; if (f) importScriptFile(f); e.target.value = ""; } }),
				h("button", { className: "dsh-tavern-script-file", disabled: scriptBusy, onClick: function () { scriptFileRef.current && scriptFileRef.current.click(); } }, "导入新剧本并绑定"),
				script ? h("button", { className: "dsh-tavern-script-file", disabled: scriptBusy, onClick: deleteScript }, "解绑") : null
			);
			const scriptHero = h("details", { className: "dsh-tavern-script-hero", onToggle: function (event) { if (event.currentTarget.open) loadScriptCatalog(); } },
				h("summary", { className: "dsh-tavern-script-hero-title" }, script ? ("剧本模式 · " + script.title) : "剧本模式 · 未绑定"),
				h("div", { className: "dsh-tavern-script-hero-help" }, "绑定剧本后，新开的游玩对话会自动进入剧本模式。Agent 按剧情进度分段读取当前片段并围绕它续写，每轮完成后推进阅读位置；不会一次载入整本剧本，也不要求玩家照原文行动。更换或解绑会影响所有使用这张人物卡的剧本对话。"),
				scriptPanel,
				scriptError ? h("div", { className: "dsh-card-error" }, scriptError) : null
			);
			const boundWorldBooks = worldBookBinding && worldBookBinding.kind === "multiple" ? worldBookBinding.books : worldBookBinding && worldBookBinding.source ? [worldBookBinding] : [];
			const hasWorldBookBinding = boundWorldBooks.length > 0;
			const ownWorldBook = props.view.card.character_book;
			const ownWorldBookName = String(ownWorldBook && ownWorldBook.name || "").trim() || String(props.view.card.name || "").trim() || cardPath;
			const worldBookChoices = availableWorldBooks.filter(function (item) { return !(item.kind === "card" && item.cardPath === cardPath); });
			const worldBookPanel = h("div", { className: "dsh-tavern-worldbook" },
				!hasWorldBookBinding ? h("div", { className: "dsh-tavern-worldbook-note" }, "尚未绑定世界书") : null,
				boundWorldBooks.map(function (book, index) {
					return h("div", { key: worldBookChoiceValue(book.source), className: "dsh-tavern-script-row" },
						h("button", { className: "dsh-tavern-worldbook-add dsh-tavern-worldbook-bound", disabled: worldBookBusy || !book.available, onClick: function () { if (typeof props.onOpenWorldBook === "function") props.onOpenWorldBook(book.source); } }, (index === 0 ? "主书 · " : "") + (book.name || "世界书不可用")),
						h("button", { className: "dsh-tavern-script-file", disabled: worldBookBusy || index === 0, onClick: function () { moveWorldBook(index, -1); } }, "上移"),
						h("button", { className: "dsh-tavern-script-file", disabled: worldBookBusy || index === boundWorldBooks.length - 1, onClick: function () { moveWorldBook(index, 1); } }, "下移"),
						h("button", { className: "dsh-tavern-script-file", disabled: worldBookBusy, onClick: function () { unbindWorldBook(book.source); } }, "解绑")
					);
				}),
				addingWorldBook ? h("div", { className: "dsh-tavern-script-row" },
					h("select", { value: selectedWorldBook, disabled: worldBookBusy || worldBookCatalogLoading, onChange: function (event) { setSelectedWorldBook(event.target.value); } },
						h("option", { value: "" }, worldBookCatalogLoading ? "正在读取世界书库…" : "选择世界书"),
						ownWorldBook && typeof ownWorldBook === "object" ? h("option", { value: worldBookChoiceValue({ kind: "card", cardPath: cardPath }) }, ownWorldBookName + "（当前人物卡）") : null,
						worldBookChoices.map(function (item) { const value = worldBookChoiceValue(item); return h("option", { key: value, value: value }, item.kind === "card" ? item.name + "（人物卡：" + item.cardName + "）" : item.name + "（独立世界书）"); })
					),
					h("button", { className: "dsh-tavern-script-primary", disabled: worldBookBusy || !selectedWorldBook || boundWorldBooks.some(function (book) { return worldBookChoiceValue(book.source) === selectedWorldBook; }), onClick: bindSelectedWorldBook }, worldBookBusy ? "处理中…" : "确认绑定"),
					h("button", { className: "dsh-tavern-script-file", disabled: worldBookBusy, onClick: function () { setAddingWorldBook(false); setSelectedWorldBook(""); } }, "取消")
				) : h("button", { className: "dsh-tavern-worldbook-add dsh-tavern-worldbook-new", disabled: worldBookBusy, onClick: function () { setAddingWorldBook(true); loadWorldBookCatalog(); } }, "＋ 新增绑定"),
				h("div", { className: "dsh-tavern-worldbook-note" }, "多本世界书可能相互冲突，引发异常"),
				worldBookError ? h("div", { className: "dsh-card-error" },
					worldBookError,
					h("button", { className: "dsh-tavern-btn", disabled: worldBookCatalogLoading, onClick: function () { loadWorldBookCatalog(true); } }, worldBookCatalogLoading ? "正在读取…" : "重新读取")
				) : null,
				worldBookCatalogWarning ? h("div", { className: "dsh-card-error" }, worldBookCatalogWarning) : null
			);
			return h("aside", { className: "dsh-tavern-status" },
				h("div", { className: "dsh-tavern-status-head" },
					props.onBack ? h("button", { className: "dsh-tavern-btn", onClick: async ()=>{if(!cardDirty||(await askConfirm("放弃尚未保存的角色卡修改？")))props.onBack()} }, "← 返回人物卡库") : null,
					h("div", { className: "dsh-tavern-status-role" }, props.view.card.name),
					h("div", { className: "dsh-tavern-question-sub" }, props.view.card.path ? props.view.card.path.split("/").pop() : ""),
					props.library ? h("div", { className: "dsh-tavern-library-head-actions" }, props.onAttach ? h("button", { className: "dsh-tavern-btn", onClick: props.onAttach }, "在对话中引用") : null, h("details", { className: "dsh-tavern-resource-more", onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }, onKeyDown: event => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary").focus(); } }, onClick: event => { if (event.target.closest("button:not(:disabled)")) event.currentTarget.open = false; } }, h("summary", { "aria-label": "人物卡操作" }, "更多"), h("div", { className: "dsh-tavern-resource-more-items", role: "group", "aria-label": "人物卡操作" }, h("button", { className: "dsh-tavern-btn", onClick: async function(){if(!cardDirty||(await askConfirm('重命名将放弃未保存的人物卡草稿，继续？')))props.onRename();} }, "重命名文件"), h("button", { className: "dsh-tavern-btn", onClick: props.onExport }, "导出"), h("button", { className: "dsh-tavern-btn", onClick: props.onDelete }, "删除")))) : null
				),
				props.library ? h(CardArchiveButton, { key: cardPath, cardPath, cardName: props.view.card.name, onChanged: props.onArchiveChanged, disabled: busy || cardDirty || props.busy }) : null,
				scriptHero,
				h("div", { className: "dsh-tavern-card-fields" },
					h("details", { className: "dsh-tavern-card-advanced", open: true }, h("summary", null, "基本信息"), F("name", "角色名称"), F("tags", "标签"), F("description", "角色描述", true), F("personality", "性格"), F("scenario", "场景设定"), F("first_mes", "开场白", true), F("alternate_greetings", "备选开场白（--- 分隔）"), F("system_prompt", "系统提示"), F("post_history_instructions", "历史后指令"), F("mes_example", "对话示例", true), F("creator_notes", "创作者备注")),
					h("details", { ref: worldBookDetailsRef, className: "dsh-tavern-card-advanced", onToggle: function (event) { if (event.currentTarget.open) loadWorldBookCatalog(); } }, h("summary", null, "世界书 · " + boundWorldBooks.length + " 本"), worldBookPanel),
					h("details", { className: "dsh-tavern-card-advanced" }, h("summary", null, "扩展内容 · " + extensionCount + " 项"), extensionPanel),
					error ? h("div", { id:fieldId+"-error", role:"alert", className: "dsh-card-error" }, error) : null,
					h("div", { className: "dsh-tavern-card-save" }, h("button", { className: "dsh-card-primary", disabled: busy, onClick: save }, busy ? "保存中…" : "保存字段"), h("button", {className:"dsh-tavern-btn",disabled:busy || cardDirty || !cardPath,onClick:restoreOriginal},"从原版恢复…"))
				)
			);
		}
		function register(input) {
			const ctx = input.ctx;
			const appendMention = input.appendMention;
			let worldBookRequest = 0;
			return ctx.effect(() => ctx.betterSidebar.registerTab({
				id: "dsh-tavern:cards",
				title: "人物卡库",
				order: 3,
				single: true,
				component: function (props) {
					return React.createElement(CardLibraryTab, Object.assign({}, props, {
						appendMention: function (path, label) { appendMention(props.scope.sessionId, "card", path, label); },
						archiveSession: function (sessionId) { return tavernHostNavigationFor(ctx).archive(sessionId); },
						openWorldBook: function (source) {
							ctx.betterSidebar.openTab({ type: "dsh-tavern:worldbooks" }, { sessionId: props.scope.sessionId });
							ctx.betterSidebar.updateTab("dsh-tavern:worldbooks", { meta: { worldBookSource: source, worldBookRequest: ++worldBookRequest } });
						}
					}));
				}
			}), "dsh-tavern: Better Sidebar card library tab");
		}
		return Object.freeze({ register: register, Library: CardLibraryTab });
		}
		const cardLibraryFeature = createCardLibraryFeatureModule();

        function openManualResourceLibrary(kind, meta) {
            const titles = { cards: '人物卡库', presets: '预设库', worldbooks: '世界书库', resources: '剧本库' };
            if (titles[kind]) tavernFloatingWindows.openResourceLibrary(kind, titles[kind], meta);
        }
        function TavernManualResourceWorkspace(props) {
            const h = React.createElement;
            const entries = React.useSyncExternalStore(tavernFloatingWindows.subscribe, tavernFloatingWindows.getSnapshot, tavernFloatingWindows.getSnapshot);
            return h(React.Fragment, null, entries.filter(item => item.resourceLibrary).map(item => h(TavernFloatingWindow, {
                key: item.id, item,
                renderContent: onDirty => {
                    const common = { scope: {}, visible: true, tab: { meta: item.meta }, onDirty };
                    const library = { cards: cardLibraryFeature.Library, presets: presetLibraryFeature.Library, worldbooks: worldBookLibraryFeature.Library, resources: resourcesLibraryFeature.Library }[item.resourceLibrary];
                    return h('section', { 'data-tavern-owned-ui': true, 'data-resource-context': 'shared' },
                        h('nav', { 'aria-label': '人工资源库' }, Object.entries({ cards: '人物卡库', presets: '预设库', worldbooks: '世界书库', resources: '剧本库' }).map(([kind, title]) => h('button', { key: kind, className: 'dsh-tavern-btn', 'aria-current': kind === item.resourceLibrary ? 'page' : undefined, onClick: () => openManualResourceLibrary(kind) }, title))),
                        h('p', { className: 'dsh-tavern-question-sub' }, '人工管理共享资源；修改按原有共享规则生效。应用到本局、私有改动和在对话中引用，请先打开相应对话。'),
                        h(library, Object.assign({}, common, { archiveSession: props.archiveSession, openWorldBook: source => openManualResourceLibrary('worldbooks', { worldBookSource: source, worldBookRequest: Date.now() }) })));
                }
            })));
        }

		function TavernDockedPanel(props) {
			const ref = React.useRef(null);
			React.useLayoutEffect(function () {
				tavernPanelRegistry.dock(props.id, ref.current);
				return function () { tavernPanelRegistry.restore(props.id); };
			}, [props.id]);
			return React.createElement("div", { ref: ref });
		}
		function TavernPersistentStatusRuntime(props) {
			const entries = React.useSyncExternalStore(tavernPanelRegistry.subscribe, tavernPanelRegistry.inspect);
			const [selected, setSelected] = React.useState("");
			const [refreshes, setRefreshes] = React.useState({});
			const view = props.view;
			const statuses = view && isPlayMode(view.mode) ? (view.tavernStatusViews || (view.tavernStatusView ? [view.tavernStatusView] : [])) : [];
			const manual = entries.filter(function (entry) { return entry.sessionId === props.sessionId && entry.pinned; });
			const newest = manual.reduce(function (latest, entry) { return !latest || entry.activation > latest.activation ? entry : latest; }, null);
			React.useEffect(function () { if (newest) setSelected(newest.id); }, [props.sessionId, newest && newest.activation]);
			const ids = statuses.map(function (panel) { return panel.viewId; }).concat(manual.map(function (entry) { return entry.id; }));
			const active = ids.includes(selected) ? selected : ids[0];
			if (!view || !view.tavernHelper || !ids.length) return null;
			const h = React.createElement;
			return h("section", { className: "dsh-tavern-status-runtime" },
				h("div", { className: "dsh-tavern-panel-tabs", role: "tablist", "aria-label": "人物卡面板" },
					statuses.concat(manual.map(function (entry) { return { viewId: entry.id, title: entry.title }; })).map(function (panel) {
						return h("button", { key: panel.viewId, role: "tab", type: "button", "aria-selected": active === panel.viewId,
							className: "dsh-tavern-btn", onClick: function () { setSelected(panel.viewId); } }, panel.title || "角色状态");
					})),
				statuses.map(function (statusView) { return h("div", { key: props.sessionId + statusView.viewId, role: "tabpanel", hidden: active !== statusView.viewId,
					"data-status-view-id": statusView.viewId, "data-template-revision": statusView.templateRevision },
					h("button", { type: "button", className: "dsh-tavern-btn", title: "重新加载此面板，未保存的输入会清空", onClick: function () { setRefreshes(function (previous) { return Object.assign({}, previous, { [statusView.viewId]: (previous[statusView.viewId] || 0) + 1 }); }); } }, "刷新当前面板"), h(TavernMessageFrame, {
					key: props.sessionId + statusView.viewId + (refreshes[statusView.viewId] || 0), preserveInstance: true, refreshLegacyStatus: true,
					content: String(statusView.content), sessionId: props.sessionId,
					turn: Math.max(1, Number(statusView.targetTurn) || 1), partIndex: Math.max(0, Number(statusView.sourcePartIndex) || 0),
					panelId: statusView.viewId, helperContext: view.tavernHelper,
					trustedCardMode: Boolean(view.tavernRuntimePolicy && view.tavernRuntimePolicy.trustedCardMode),
					eager: true, persistent: true, followContentFont: false, executeSlash: props.executeSlash,
					observeMvuView: false, runtimeReporting: true
				})); }),
				manual.map(function (entry) { return h("div", { key: entry.id, role: "tabpanel", hidden: active !== entry.id },
					h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { tavernPanelRegistry.pin(entry.id, false); } }, "返回原消息"),
					h(TavernDockedPanel, { id: entry.id })); })
			);
		}

		function latestTavernAssistantMessageId(snapshot) {
			// alpha.2 keeps message projections on Chat, separate from Session lifecycle.
			const nodes = snapshot && snapshot.legacy && snapshot.legacy.nodes || [];
			for (let index = nodes.length - 1; index >= 0; index -= 1) {
				if (nodes[index].kind === "assistant" && nodes[index].messageId) return nodes[index].messageId;
			}
			return null;
		}

		// @include turn-error-controls.js

		function createSupersededErrorProjection(root) {
			const owned = new Map();
			function restore(row, previous) {
				row.hidden = previous.hidden;
				if (row.style) row.style.display = previous.display;
			}
			function dispose() {
				for (const [row, previous] of owned) restore(row, previous);
				owned.clear();
			}
			function apply(turns) {
				const hidden = new Set(turns.map(String));
				const rows = root.querySelectorAll('[data-chat-flow-kind]');
				const keep = new Set();
				let pending = [];
				let failedTurn = "";
				function flush(turn) {
					for (const row of pending) {
						const owner = row.getAttribute("data-chat-turn") || turn;
						if (!hidden.has(owner)) continue;
						keep.add(row);
						if (!owned.has(row)) owned.set(row, { hidden: row.hidden, display: row.style && row.style.display });
						row.hidden = true;
						// Native process rows update `hidden` themselves when folding.
						// Keep suppression independent of that presentation state.
						if (row.style) row.style.display = "none";
					}
					pending = [];
				}
				for (const row of rows) {
					pending.push(row);
					const kind = row.getAttribute("data-chat-flow-kind");
					if (kind !== "turn-error" && kind !== "turn-tail") { failedTurn = ""; continue; }
					// Legacy rows have message IDs, not turn IDs. The terminal error or
					// tail anchors the whole turn, including its input and reasoning.
					// A failed tail can be empty, so inherit its preceding error's turn.
					const key = row.getAttribute("data-chat-flow-key") || "";
					const prefix = kind.length + ":" + kind;
					const keyTurn = key.startsWith(prefix) ? key.slice(prefix.length) : "";
					const tail = kind === "turn-tail" && row.querySelector ? row.querySelector("[data-turn-tail]") : null;
					const turn = row.getAttribute("data-chat-turn") || row.getAttribute("data-turn-tail") || (tail && tail.getAttribute("data-turn-tail")) || (/^\d+$/.test(keyTurn) ? keyTurn : "") || (kind === "turn-tail" ? failedTurn : "");
					flush(turn);
					failedTurn = kind === "turn-error" ? turn : "";
				}
				// alpha has explicit ownership even before its tail is mounted.
				flush("");
				for (const [row, previous] of owned) {
					if (!keep.has(row)) { restore(row, previous); owned.delete(row); }
				}
			}
			return { apply: apply, dispose: dispose };
		}
		// One owner for persisted suppression and legacy browser-only history records.
		// Kept in the loader bundle so DSH needs no new browser module protocol.
		function createTurnHistoryProjection(options) {
			options = options || {};
			const originalDisplay = new Map();
			function setDisplay(node, value) {
				if (!originalDisplay.has(node)) originalDisplay.set(node, node.style.display);
				node.style.display = value;
			}
			function restoreDisplay(node) {
				if (originalDisplay.has(node)) node.style.display = originalDisplay.get(node);
			}
			const root = options.root || function () { return document.querySelector(".dsh-tavern-history-window") || document.querySelector("[data-conversation-scroll]") || document.querySelector("[data-chat-flow]") || document; };
			const storage = options.storage || function () { return window.localStorage; };
            const legacy = new Map();
            function legacyTurns(key) { if (!legacy.has(key)) legacy.set(key, JSON.parse(storage().getItem(key) || "{}")); return legacy.get(key); }
		const HIDDEN_TURNS_KEY = "dsh-tavern-hidden-turns";
		const ROLLED_BACK_TURNS_KEY = "dsh-tavern-rolled-back-turns";
		const HIDDEN_REGEN_USER_TURNS_KEY = "dsh-tavern-hidden-regen-user-turns";
		function forgetHiddenTurn(storageKey, sessionId, turn) {
			try {
				const all = legacyTurns(storageKey);
				const list = Array.isArray(all[sessionId]) ? all[sessionId].filter(function (item) { return Number(item) !== Number(turn); }) : [];
				if (list.length) all[sessionId] = list;
				else delete all[sessionId];
				storage().setItem(storageKey, JSON.stringify(all));
			} catch (err) {}
		}
		function hideUserForTurnTail(tail) {
			if (!tail) return;
			let sib = tail.previousElementSibling;
			while (sib) {
				const kind = sib.getAttribute("data-chat-flow-kind");
				if (kind === "user") {
					setDisplay(sib, "none");
					break;
				}
				if (kind === "turn-tail") break;
				sib = sib.previousElementSibling;
			}
		}
		function applyHiddenRegenUserTurns(sessionId) {
			try {
				const all = legacyTurns(HIDDEN_REGEN_USER_TURNS_KEY);
				const turns = all[sessionId];
				if (!Array.isArray(turns) || turns.length === 0) return;
				const set = new Set(turns.map(String));
				const tails = root().querySelectorAll('[data-chat-flow-kind="turn-tail"]');
				for (let i = 0; i < tails.length; i++) {
					const tail = tails[i];
					if (!set.has(tailTurnOf(tail))) continue;
					hideUserForTurnTail(tail);
				}
			} catch (err) {}
		}
		function hideTurnTail(el) {
			if (!el) return;
			setDisplay(el, "none");
			let sib = el.previousElementSibling;
			while (sib) {
				const kind = sib.getAttribute("data-chat-flow-kind");
				if (kind === "user" || kind === "turn-tail") break;
				setDisplay(sib, "none");
				sib = sib.previousElementSibling;
			}
		}
		function showTurnTail(el) {
			if (!el) return;
			restoreDisplay(el);
			let sib = el.previousElementSibling;
			while (sib) {
				const kind = sib.getAttribute("data-chat-flow-kind");
				if (kind === "user" || kind === "turn-tail") break;
				restoreDisplay(sib);
				sib = sib.previousElementSibling;
			}
		}
		function hideTurnTailWithUser(el) {
			if (!el) return;
			setDisplay(el, "none");
			const turn = el.getAttribute("data-chat-turn");
			let sib = el.previousElementSibling;
			while (sib) {
				const kind = sib.getAttribute("data-chat-flow-kind");
				if (kind === "turn-tail") break;
				const siblingTurn = sib.getAttribute("data-chat-turn");
				if (turn && siblingTurn && siblingTurn !== turn) break;
				// System prompts precede the user row. Hide through the turn boundary,
				// not just through its input; alpha also supplies explicit ownership.
				setDisplay(sib, "none");
				sib = sib.previousElementSibling;
			}
		}
		function tailTurnOf(el) {
			if (!el) return "";
			if (el.getAttribute("data-chat-turn")) return el.getAttribute("data-chat-turn");
			if (el.getAttribute("data-turn-tail")) return el.getAttribute("data-turn-tail");
			const inner = el.querySelector("[data-turn-tail]");
			return inner ? inner.getAttribute("data-turn-tail") : "";
		}
		function applyHiddenTurns(sessionId) {
			try {
				const all = legacyTurns(HIDDEN_TURNS_KEY);
				const turns = all[sessionId];
				if (!Array.isArray(turns) || turns.length === 0) return;
				const set = new Set(turns.map(String));
				const tails = root().querySelectorAll('[data-chat-flow-kind="turn-tail"]');
				for (let i = 0; i < tails.length; i++) {
					const tail = tails[i];
					if (!set.has(tailTurnOf(tail))) continue;
					hideTurnTail(tail);
				}
			} catch (err) {}
		}
		function applyRolledBackTurns(sessionId) {
			try {
				const all = legacyTurns(ROLLED_BACK_TURNS_KEY);
				const turns = all[sessionId];
				if (!Array.isArray(turns) || turns.length === 0) return;
				const set = new Set(turns.map(String));
				const tails = root().querySelectorAll('[data-chat-flow-kind="turn-tail"]');
				for (let i = 0; i < tails.length; i++) {
					const tail = tails[i];
					if (!set.has(tailTurnOf(tail))) continue;
					hideTurnTailWithUser(tail);
				}
			} catch (err) {}
		}
		function applySuppressedDshTurns(turns, regeneratedDshTurns) {
			const set = new Set((Array.isArray(turns) ? turns : []).map(String));
			if (set.size === 0) return;
			const visibleRegenerations = new Set(Object.values(regeneratedDshTurns && typeof regeneratedDshTurns === "object" ? regeneratedDshTurns : {}).map(String));
			const tails = root().querySelectorAll('[data-chat-flow-kind="turn-tail"]');
			for (let i = 0; i < tails.length; i++) {
				const tail = tails[i];
				const turn = tailTurnOf(tail);
				if (!set.has(turn)) continue;
				if (visibleRegenerations.has(turn)) {
					showTurnTail(tail);
					hideUserForTurnTail(tail);
				} else hideTurnTailWithUser(tail);
			}
		}
		function applyRegeneratedDshTurns(regeneratedDshTurns) {
			const mappings = regeneratedDshTurns && typeof regeneratedDshTurns === "object" ? regeneratedDshTurns : {};
			const hiddenStoryTurns = new Set(Object.keys(mappings).map(String));
			if (hiddenStoryTurns.size === 0) return;
			const tails = root().querySelectorAll('[data-chat-flow-kind="turn-tail"]');
			for (let i = 0; i < tails.length; i++) {
				const tail = tails[i];
				if (hiddenStoryTurns.has(tailTurnOf(tail))) hideTurnTail(tail);
			}
		}
			function apply(sessionId, turns, regeneratedDshTurns) {
				for (const [node, value] of originalDisplay) node.style.display = value;
				originalDisplay.clear();
				applySuppressedDshTurns(turns, regeneratedDshTurns);
				applyRegeneratedDshTurns(regeneratedDshTurns);
				applyHiddenTurns(sessionId);
				applyRolledBackTurns(sessionId);
				applyHiddenRegenUserTurns(sessionId);
			}
			function regenerated(sessionId, view, tail) {
				const adopted = view && view.adopted;
				if (adopted && Number(adopted.hiddenTurn) > 0) forgetHiddenTurn(HIDDEN_TURNS_KEY, sessionId, Number(adopted.hiddenTurn));
				if (adopted && Number(adopted.syntheticTurn) > 0) forgetHiddenTurn(HIDDEN_REGEN_USER_TURNS_KEY, sessionId, Number(adopted.syntheticTurn));
				apply(sessionId, view && view.suppressedDshTurns, view && view.regeneratedDshTurns);
			}
			function rolledBack(sessionId, view) {
				apply(sessionId, view && view.suppressedDshTurns, view && view.regeneratedDshTurns);
			}
			return Object.freeze({ apply: apply, regenerated: regenerated, rolledBack: rolledBack });
		}
		function applyBodyRegenerationResult(options) {
			options.liveTavernView.setView(options.sessionId, options.view);
			options.historyProjection.regenerated(options.sessionId, options.view, options.tail);
		}

		function resolveConversationChatBinding(uiConversation, binding) {
			if (uiConversation && typeof uiConversation.binding === "function") {
				return uiConversation.binding(binding).target("chat");
			}
			if (!binding || !binding.session || typeof binding.session.subscribe !== "function" || typeof binding.session.getSnapshot !== "function") {
				throw new Error("当前 DSHA 无法提供酒馆状态所需的对话消息");
			}
			return {
				subscribe: function (listener) { return binding.session.subscribe(listener); },
				getSnapshot: function () {
					const snapshot = binding.session.getSnapshot();
					if (!snapshot || !snapshot.chat) throw new Error("当前 DSHA 的对话消息尚未就绪");
					return snapshot.chat;
				}
			};
		}

		function createPlayControlsFeatureModule() {
			const historyProjection = createTurnHistoryProjection();
			function TavernConversationExportAction(props) {
				const subscribe = React.useCallback(listener => liveTavernView.subscribe(props.sessionId, listener, {reuseCurrent:true}), [props.sessionId]);
				const hasView = () => Boolean(liveTavernView.getSnapshot(props.sessionId).view);
				const available = React.useSyncExternalStore(subscribe, hasView, hasView);
				const [busy, setBusy] = React.useState(false);
				if (!available) return null;
				async function exportText() {
					setBusy(true);
					try {
						const snapshot = props.sessions.list.getSnapshot();
						const summary = snapshot.byId && snapshot.byId[props.sessionId];
						const result = await rpc("exportConversation", { title: summary && summary.displayTitle || "" }, props.sessionId);
						const blob = new Blob(["\uFEFF", result.text], { type: "text/plain;charset=utf-8" });
						const url = URL.createObjectURL(blob);
						const link = document.createElement("a");
						link.href = url; link.download = result.filename || "对话记录.txt";
						document.body.appendChild(link); link.click(); link.remove();
						URL.revokeObjectURL(url);
					} catch (err) { tavernErrorHub.report("导出纯对话", err); }
					finally { setBusy(false); }
				}
                async function exportGame() {
                    setBusy(true);
                    try {
                        const result = await rpc("exportGamePackageFile", {}, props.sessionId);
                        const link = document.createElement("a"); link.href=result.url; link.download="game.dsh-game.json";
                        document.body.appendChild(link); link.click(); link.remove();
                    } catch (err) { tavernErrorHub.report("导出整局包",err); }
                    finally { setBusy(false); }
                }
				async function exportLogs() {
					setBusy(true);
					try {
						const result = await rpc("exportTavernLogs", {}, props.sessionId);
						const bytes = Uint8Array.from(atob(result.base64), function (value) { return value.charCodeAt(0); });
						const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
						const link = document.createElement("a");
						link.href = url; link.download = result.filename;
						document.body.appendChild(link); link.click(); link.remove();
						window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
					} catch (err) { tavernErrorHub.report("导出日志", err); }
					finally { setBusy(false); }
				}
				return React.createElement(TavernActionMenu, {label:"导出与诊断",className:"dsh-tavern-action-menu dsh-tavern-export-menu"},
					// This stylesheet is mounted only while the Tavern export action exists.
					React.createElement("style", null, 'button[class*="_sessionLogButton"]{display:none!important}.dsh-tavern-log-export{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:18px;background:transparent;color:var(--dsw-alias-label-primary);padding:6px 12px;height:32px;font:inherit;font-size:13px;cursor:pointer}.dsh-tavern-log-export:disabled{cursor:wait;opacity:.6}'),
					React.createElement("button", { className: "dsh-tavern-log-export", "data-tavern-log-export": "", disabled: busy, "aria-label": "日志", "aria-busy": busy, title: "下载对话、MVU、生图与更新日志；含私人剧情，分享前请检查隐私", onClick: exportLogs }, "日志",
						React.createElement("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, React.createElement("path", { d: "M12 3v12m-5-5 5 5 5-5M5 16v4h14v-4" }))),
					React.createElement("button", { className: "dsh-tavern-export-action", title: "最近 10 分钟，最多 120 条；不含输入或聊天内容。刷新页面后清空", onClick: () => tavernInteractionDiagnostics.download() }, "交互诊断 ↓"),
                    React.createElement("button", {className:"dsh-tavern-export-action",disabled:busy,title:"个人搬家包：含剧情、依赖和脚本私密配置；分享前请检查。主模型账号与系统设置不包含在内。",onClick:exportGame}, "整局包 ↓"),
					React.createElement("button", { className: "dsh-tavern-export-action", disabled: busy, title: "导出只包含玩家与角色正文的 TXT", onClick: exportText }, "纯对话 TXT ↓"));
			}

			function TavernCompactionAction(props) {
				const [busy, setBusy] = React.useState(false);
				const [resultLabel, setResultLabel] = React.useState("");
				const [resultTitle, setResultTitle] = React.useState("");
				const running = props.useSession(function (snapshot) { return snapshot.running; });
				async function compactContext() {
					setBusy(true);
					setResultLabel("");
					setResultTitle("");
					try {
                        const response = await rpc("runCompaction", {}, props.sessionId);
                        const operation = response.result;
                        if (!operation) { setResultLabel("暂无需要压缩的内容"); return; }
                        if (["deferred", "waiting-runtime"].includes(operation.status)) { setResultLabel("等待当前任务完成"); setResultTitle(operation.message || "当前任务尚未完成，请稍后重试压缩。"); return; }
                        const summary = "前台：" + (operation.foreground?.message || "尚未完成") + "；后台：" + (operation.background?.message || "无后台");
                        setResultTitle(summary);
                        if (operation.status !== "completed") throw new Error("上下文压缩未全部完成。" + summary);
                        setResultLabel(operation.backgroundSessionId ? "前台和后台已压缩" : "前台已压缩");
					} catch (err) { tavernErrorHub.report("压缩上下文", err); }
					finally { setBusy(false); }
				}
				return React.createElement("button", { className: props.inMenu ? "" : "dsh-tavern-choice-trigger", role: props.inMenu ? "menuitem" : undefined, disabled: busy || running, title: resultTitle || "前台使用剧情提示词、后台使用 DSH 内置提示词并联合压缩", onClick: compactContext }, busy ? "压缩中…" : (resultLabel || "压缩上下文"));
			}

            function TavernPlayerNameAction(props) {
                const [applying,setApplying]=React.useState(false);
                const live=useLiveTavernView(props.sessionId),view=live.view;
                React.useEffect(()=>{tavernAudioController(props.sessionId);return()=>{const current=window.__dshTavernAudioController;if(current?.sessionId===props.sessionId){current.player.dispose();delete window.__dshTavernAudioController}}},[props.sessionId]);
                if(!view||view.mode==='card')return null;
                const actions = [
                  ['personas','玩家：'+(view.playerName||'你'),'玩家身份'],
                  ['presets','当前预设：'+(view.runtimePreset?.name||'内置设置'),'预设管理'],
                  ['characters','角色：'+(view.card?.name||'人物卡'),'角色卡管理'],
                  ['resource-permissions','资源授信 · '+(view.resourceRestrictions?.count||0)+' 项受限','本局资源授信'],
                  ['resource-versions','本局资源版本','本局资源版本'],
                  ['prompt-template','模板：'+({full:'完整',lightweight:'轻量',disabled:'关闭'}[view.templateEngine?.engine]||'自动'),view.templateEngine?.reason||'提示词模板']
                ];
                const actionButton = ([page,label,title]) => React.createElement('button',{key:page,title:page==='prompt-template'?view.templateEngine?.reason:title,className:'dsh-tavern-player-action',onClick:()=>tavernFloatingWindows.open(props.sessionId,page,title,page)},label);
                return React.createElement('div',{className:'dsh-tavern-play-management'},
                    ...actions.slice(0,3).map(actionButton),
                    React.createElement(TavernActionMenu,{label:'本局工具'},...actions.slice(3).map(actionButton)),
                    view.resourceRestrictions?.count > 0 ? actionButton(['resource-permissions','资源受限 · '+view.resourceRestrictions.count+' 项','查看本局资源限制']) : null,
                    view.scriptLibraryUpdate?.available?React.createElement('button',{className:'dsh-tavern-player-action',disabled:applying||!!view.activity?.busy,onClick:async()=>{setApplying(true);try{await rpc('applyTavernScriptLibrary',{expectedLifecycleRevision:view.scriptLibraryUpdate.lifecycleRevision},props.sessionId);liveTavernView.invalidate(props.sessionId)}catch(error){tavernErrorHub.report('应用脚本库版本',error)}finally{setApplying(false)}}},applying?'正在应用脚本…':'脚本库版本不同 · 应用'):null);
            }

            function TavernCreationInputHint(props) {
                const mode = useTavernSessionMode(props.sessionId);
                if (mode !== 'card') return null;
                return React.createElement('p', {className:'dsh-tavern-creation-hint'},
                    '在输入框中填写你的创作要求；已有任务说明时，可在末尾补充，或直接发送让 AI 继续询问。');
            }

			// 暂时保留自研手机实现，但不从产品界面挂载；现阶段优先兼容人物卡自带手机。
			function TavernPhone(props) {
				const h = React.createElement;
				const [page, setPage] = React.useState("home");
				const [contactId, setContactId] = React.useState("");
				const [draft, setDraft] = React.useState("");
				const [busy, setBusy] = React.useState(false);
				const [phone, setPhone] = React.useState(props.view.phoneChat || { contacts: [], threads: [] });
				const [optimistic, setOptimistic] = React.useState("");
				const messagesRef = React.useRef(null);
				React.useEffect(function () { setPhone(props.view.phoneChat || { contacts: [], threads: [] }); }, [props.view.phoneChat]);
				const contacts = Array.isArray(phone.contacts) ? phone.contacts : [];
				const contact = contacts.find(function (item) { return item.id === contactId; }) || null;
				const thread = (Array.isArray(phone.threads) ? phone.threads : []).find(function (item) { return item.contactId === contactId; }) || { messages: [] };
				React.useEffect(function () {
					const element = messagesRef.current;
					if (element) element.scrollTop = element.scrollHeight;
				}, [contactId, thread.messages.length, optimistic, busy]);
				function clock() {
					const date = new Date();
					return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
				}
				function openContact(next) { setContactId(next.id); setPage("chat"); setDraft(""); }
				async function send() {
					const text = draft.trim();
					if (!contact || !text || busy) return;
					const requestId = "phone-" + Date.now() + "-" + Math.random().toString(36).slice(2);
					setDraft(""); setOptimistic(text); setBusy(true);
					try {
						const result = await rpc("sendPhoneMessage", { contactId: contact.id, text: text, requestId: requestId }, props.sessionId);
						setPhone(result.phoneChat || phone);
						setOptimistic("");
						liveTavernView.invalidate(props.sessionId);
					} catch (error) {
						setOptimistic("");
						tavernErrorHub.report("手机聊天", error);
						liveTavernView.invalidate(props.sessionId);
					} finally { setBusy(false); }
				}
				function timeLabel(value) {
					if (!value) return "";
					const date = new Date(value);
					return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
				}
				let content;
				if (page === "home") {
					content = h("div", { className: "dsh-tavern-phone-home" },
						h("button", { className: "dsh-tavern-phone-app", onClick: function () { setPage("contacts"); }, "aria-label": "打开消息" },
							h("span", { className: "dsh-tavern-phone-app-icon", "aria-hidden": "true" }),
							h("span", { className: "dsh-tavern-phone-app-label" }, "消息")
						)
					);
				} else if (page === "contacts") {
					content = h("div", { className: "dsh-tavern-phone-page" },
						h("div", { className: "dsh-tavern-phone-nav" }, h("button", { onClick: function () { setPage("home"); } }, "‹ 主屏"), h("strong", null, "消息"), h("span", null)),
						contacts.length ? h("div", { className: "dsh-tavern-phone-contact-list" }, contacts.map(function (item) {
							const itemThread = (phone.threads || []).find(function (value) { return value.contactId === item.id; }) || {};
							return h("button", { key: item.id, className: "dsh-tavern-phone-contact", onClick: function () { openContact(item); } },
								h("span", { className: "dsh-tavern-phone-avatar" }, item.name.slice(0, 1)),
								h("span", { className: "dsh-tavern-phone-contact-copy" }, h("span", { className: "dsh-tavern-phone-contact-name" }, item.name), h("span", { className: "dsh-tavern-phone-contact-preview" }, itemThread.preview || (item.main ? "开始聊天" : "尚无消息"))),
								h("time", { className: "dsh-tavern-phone-contact-time" }, timeLabel(itemThread.updatedAt))
							);
						})) : h("div", { className: "dsh-tavern-phone-empty" }, "暂时没有可聊天的人物。人物卡主角或后台建立的人物设计会出现在这里。")
					);
				} else {
					const messages = Array.isArray(thread.messages) ? thread.messages : [];
					content = h("div", { className: "dsh-tavern-phone-page" },
						h("div", { className: "dsh-tavern-phone-nav" }, h("button", { onClick: function () { setPage("contacts"); } }, "‹ 消息"), h("strong", null, contact ? contact.name : "联系人"), h("span", null)),
						h("div", { ref: messagesRef, className: "dsh-tavern-phone-messages" },
							messages.length || optimistic ? messages.map(function (message) {
								return h("div", { key: message.id, className: "dsh-tavern-phone-bubble " + message.role + " " + message.status }, message.text, message.status === "failed" ? h("span", { className: "dsh-tavern-phone-message-error" }, message.error || "发送失败") : null);
							}).concat(optimistic ? [h("div", { key: "optimistic", className: "dsh-tavern-phone-bubble user pending" }, optimistic)] : []) : h("div", { className: "dsh-tavern-phone-empty" }, "发一条消息，开始这段独立私聊。")
						),
						h("div", { className: "dsh-tavern-phone-compose" },
							h("textarea", { rows: 1, value: draft, maxLength: 1200, disabled: busy || !contact, placeholder: busy ? "对方正在回复…" : "输入消息", onChange: function (event) { setDraft(event.target.value); }, onKeyDown: function (event) { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } } }),
							h("button", { disabled: busy || !contact || draft.trim() === "", onClick: send, "aria-label": "发送消息" }, busy ? "…" : "↑")
						)
					);
				}
				return h("aside", { className: "dsh-tavern-status dsh-tavern-phone-host" },
					h("div", { className: "dsh-tavern-phone-toolbar" }, h("button", { className: "dsh-tavern-phone-exit", onClick: props.onClose }, "退出手机视图")),
					h("div", { className: "dsh-tavern-phone-device" }, h("div", { className: "dsh-tavern-phone-island", "aria-hidden": "true" }), h("div", { className: "dsh-tavern-phone-screen" }, h("div", { className: "dsh-tavern-phone-statusbar" }, h("span", null, clock()), h("span", { className: "dsh-tavern-phone-status-icons" }, "▮▮ ᴡɪғɪ ▰")), content, h("div", { className: "dsh-tavern-phone-indicator", "aria-hidden": "true" })))
				);
			}

			function TavernRuntimeNotice(props) {
				if (!props.notice) return null;
				return React.createElement("div", { role: "alert", className: "dsh-card-error" }, props.notice.message, React.createElement("p", null, "可在设置中的状态恢复页检查并重试，也可导出诊断日志。"));
			}
			function TavernGenerationFeedback(props) {
                const h = React.createElement, view = props.view || {}, notice = view.modelOutputNotice?.notice, failure = view.foregroundError;
                return h(React.Fragment, null,
                    notice ? h("div", {className:"dsh-tavern-muted"}, "最近一次输出长度调整：按" + (notice.source === 'provider-rejection' ? '接口返回的上限' : '模型配置') + "从 " + notice.requested + " 调整为 " + notice.applied + " tokens；预设原值保留。") : null,
                    failure ? h("div", {className:"dsh-card-error"}, failure.message || "前台正文生成失败，请重新生成本轮正文。",
                        failure.partialText ? h("details", null, h("summary", null, "已保留的未完成正文"), h("textarea", {readOnly:true,value:failure.partialText,rows:8,style:{width:'100%',boxSizing:'border-box'},'aria-label':'已保留的未完成正文'})) : null
                    ) : null
                );
            }
        // @include modules/director-queue.js
        // @include modules/design-editor.js
        // @include modules/creative-play.js
        // @include modules/story-ledger.js
			function TavernStatusPanel(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const [error, setError] = usePersistentError("酒馆状态");
			const [guideDraft, setGuideDraft] = React.useState("");
			React.useEffect(()=>{setGuideDraft("")},[props.sessionId]);
			const guideInputRef = React.useRef(null);
			const [guideBusy, setGuideBusy] = React.useState(false);
			const [guideError, setGuideError] = usePersistentError("Guide");
			const [guideNotice, setGuideNotice] = React.useState("");
			const [debugBusy, setDebugBusy] = React.useState(false);
			const [settlementRetryBusy, setSettlementRetryBusy] = React.useState(false);
			const [cardUpdateBusy, setCardUpdateBusy] = React.useState(false);
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const stateKey = String(running) + ":" + String(latestMessageId || "");
			const liveState = useLiveTavernView(props.sessionId, stateKey);
			const view = liveState.view;
			const loadState = liveState.phase;
			const missingCard = isMissingTavernCardError(liveState.error);
			const debugTurns = view && Array.isArray(view.debugTurns) ? view.debugTurns : [];
			const latestDebugTurn = Number(debugTurns[0] && debugTurns[0].turn) || 0;
			React.useEffect(function () {
				setError(missingCard ? "" : (liveState.error || ""));
			}, [liveState.error, missingCard]);
			// 87c4b25a: the 设计人物 button runs one background design task; follow it while it runs.
			const [designBusy, setDesignBusy] = React.useState(false);
            const [designPreview,setDesignPreview]=React.useState(null);
            const [designNotice,setDesignNotice]=React.useState("");
			const [designError, setDesignError] = React.useState("");
			const designStatus = view && view.characterDesignTask && view.characterDesignTask.status;
			React.useEffect(function () {
				if (designStatus !== "running") return undefined;
				const timer = setInterval(function () { liveTavernView.invalidate(props.sessionId); }, 2000);
				return function () { clearInterval(timer); };
			}, [designStatus, props.sessionId]);
			async function designCharacter() {
				const guidance = await askTavernText({ title: "设计人物", description: "写明要设计的人物和要求，例如：新登场的女剑客林霜，冷淡寡言，与主角有旧怨。可先预览各字段的变化，再决定是否存进人物档案及本局世界书。", placeholder: "人物与要求", maxLength: 4000 });
				if (!guidance || !guidance.trim()) return;
				setDesignBusy(true); setDesignError("");setDesignNotice("");
				try { setDesignPreview(await rpc("previewCreativePlay", { kind:"character",guidance: guidance.trim() }, props.sessionId)); }
				catch (err) { setDesignError(String(err && err.message || err)); }
				finally { setDesignBusy(false); }
			}
            async function adoptDesign(){
                if(designBusy || !designPreview)return;
                setDesignBusy(true);setDesignError("");
                try{
                    const result=await rpc("changeCreativePlay",designPreview,props.sessionId);
                    liveTavernView.setView(props.sessionId,result.view);
                    setDesignPreview(null);
                    setDesignNotice((result.notes||[]).join("；"));
                }catch(e){setDesignError(String(e.message||e));}
                finally{setDesignBusy(false);}
            }
			async function openDebugger() {
				if (!latestDebugTurn || debugBusy) return;
				setDebugBusy(true);
				try { await openPlayChatDebugWorkspace(props.sessionId, latestDebugTurn); }
				catch (error) { tavernErrorHub.report("交给创作助手调试", error); }
				finally { setDebugBusy(false); }
			}
			async function addGuide() {
				const text = guideDraft.trim();
				if (!text) return;
				setGuideBusy(true); setGuideError("");
				try {
					await rpc("addGuide", { text: text }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
					setGuideDraft("");
				} catch (err) { setGuideError(String(err && err.message || err)); }
				finally { setGuideBusy(false); }
			}
			async function saveGuideLibrary() {
				if (guideBusy || !(view.guides || []).length) return;
				const name = await askTavernText({ title: "Guide 方案名称", initialValue: "本局 Guide", maxLength: 80 });
				if (!name) return;
				setGuideBusy(true); setGuideError(""); setGuideNotice("");
				try {
					await rpc("saveGuideLibrary", { name }, props.sessionId);
					notifyTavernDataChanged(["guide-library"], "guide-library");
					setGuideNotice("已保存到 Guide 库，本局 Guide 保持不变。");
				} catch (err) { setGuideError(String(err && err.message || err)); }
				finally { setGuideBusy(false); }
			}
			async function removeGuide(id) {
				setGuideBusy(true); setGuideError("");
				try {
					await rpc("deleteGuide", { id: id }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
				} catch (err) { setGuideError(String(err && err.message || err)); }
				finally { setGuideBusy(false); }
			}
			async function applyUpdatedCard() {
				if (cardUpdateBusy || !view?.cardUpdate) return;
				if (!(await askConfirm("将保留全部对话历史和当前进度，后续请求使用新版人物卡与世界书，并更新卡片配套脚本（保留脚本 ID、设置与变量）。世界书中的本局临时编辑会被库中版本替换。更新可能使提示词缓存失效，增加下一次请求的耗时和费用。\n\n当前变量不会重置。如果修改了 MVU 变量结构，需要另行迁移变量，本操作不会自动迁移。继续吗？"))) return;
				setCardUpdateBusy(true);
				try { await rpc("applyUpdatedCard", { digest: view.cardUpdate.digest }, props.sessionId); liveTavernView.invalidate(props.sessionId); }
				catch (error) { tavernErrorHub.report("应用新版人物卡", error); }
				finally { setCardUpdateBusy(false); }
			}
			async function retrySettlement() {
				if (!view || settlementRetryBusy) return;
				setSettlementRetryBusy(true);
				try {
					await rpc("retrySettlement", { turn: view.settlementTurn }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
				} catch (retryError) { tavernErrorHub.report("重试后台结算", retryError); }
				finally { setSettlementRetryBusy(false); }
			}
			function characterDesignTime(ts) {
				if (!ts) return "";
				const date = new Date(ts);
				return (date.getMonth() + 1) + "/" + date.getDate() + " " + String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
			}
			const h = React.createElement;
			if (!view) return h("aside", { className: "dsh-tavern-status" },
				h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "状态栏")),
				h("div", { className: "dsh-tavern-status-body" },
					h("div", { className: "dsh-tavern-status-empty" }, missingCard ? "人物卡已删除，酒馆状态不可用；已有对话仍可查看。" : (loadState === "retrying" ? "正在重新连接酒馆状态…" : (error || (loadState === "loading" ? "正在加载酒馆状态…" : "选择人物卡后，这里会显示持续状态。")))),
					loadState === "retrying" || missingCard ? h("button", { className: "dsh-tavern-btn", onClick: function () { liveTavernView.invalidate(props.sessionId); } }, "重新加载") : null
				)
			);
			if (view.mode === "card") return null;
			return h("aside", { className: "dsh-tavern-status" },
				h("div", { className: "dsh-tavern-status-head" },
					h("div", { className: "dsh-tavern-status-title" }, "酒馆状态"),
					h("div", { className: "dsh-tavern-status-role" }, view.card.name),
					(view.card.tags || []).length ? h("div", { className: "dsh-tavern-status-tags" }, (view.card.tags || []).slice(0, 8).map(function (tag) { return h("span", { key: tag, className: "dsh-tavern-status-tag" }, tag); })) : null,
					h(TavernTaskStatus, { sessionId: props.sessionId, view, running, inSidebar: true })
				),
					h("div", { className: "dsh-tavern-status-body" },
					h(TavernBackgroundWait, { sessionId: props.sessionId, activity: view.activity }),
					view.rescueNotice ? h("p", { role: "status", className: "dsh-tavern-status-section" }, view.rescueNotice) : null,
					h(TavernRuntimeNotice, { notice: view.runtimeNotice }),
					view.requestMode !== "sillytavern" && view.cardUpdate?.available ? h("section", { className: "dsh-tavern-status-section" },
						h("div", { className: "dsh-tavern-status-label" }, view.cardUpdate.error ? "世界书更新暂不可用" : (view.cardUpdate.legacy || view.cardUpdate.legacyWorldbook) ? "此存档尚未记录完整资源版本" : view.cardUpdate.worldbookChanged ? "世界书已有修改" : "人物卡已有修改"),
						h("p", { className: "dsh-tavern-settings-desc" }, view.cardUpdate.error || "保留已有剧情和变量，应用库中人物卡、配套脚本与世界书，保留脚本设置和变量。更新可能使提示词缓存失效。"),
						h("button", { className: "dsh-tavern-btn", disabled: running || cardUpdateBusy || view.settleStatus === "running" || !view.cardUpdate.digest, onClick: applyUpdatedCard }, cardUpdateBusy ? "正在应用…" : "应用新版人物卡")
					) : null,
					h(TavernCardAppDock, { sessionId: props.sessionId }),
					view.card.path ? h(CardArchiveButton, {key:props.sessionId + "/" + view.card.path, cardPath:view.card.path, cardName:view.card.name, readOnly:true}) : null,
                    h(TavernReadingReference,{sessionId:props.sessionId,view,running,openTab:props.openStyleTab}),
                    h(StorySpeechPlayer,{key:props.sessionId,sessionId:props.sessionId}),
                    isPlayMode(view.mode)&&view.playTools?h(TavernCreativePlay,{sessionId:props.sessionId,view,blocked:running||view.activity?.busy}):null,
                    isPlayMode(view.mode)?h(TavernLedger,{sessionId:props.sessionId,ledger:view.ledger,busy:running||view.activity?.busy}):null,
					h("section", { className: "dsh-tavern-status-section" },
						h("button", { className: "dsh-tavern-btn", onClick: function () { props.openStyleTab("dsh-tavern:database"); } }, "数据库与预设"),
						h("small", null, "表格、填表、Advice、方案与配套导入")
					),
					view.settleStatus === "error" ? h("div", { className: "dsh-card-error" },
						h("div", null, view.settleError || "后台结算失败，请重试。"),
						h("button", { className: "dsh-tavern-btn", disabled: settlementRetryBusy, onClick: retrySettlement }, settlementRetryBusy ? "重试中…" : "重试后台结算")
					) : null,
					view.worldBookError ? h("div", { className: "dsh-card-error" }, "世界书召回失败：" + view.worldBookError) : null,
					h(TavernGenerationFeedback, {view:view}),
					view.tavernHelper ? h("section", { className: "dsh-tavern-status-section" },
						h("div", { className: "dsh-tavern-status-label" }, "人物卡状态栏"),
						h(TavernPersistentStatusRuntime, { sessionId: props.sessionId, view: view, executeSlash: props.executeSlash })
					) : null,
					(view.presentationWarnings || []).map(function (warning, index) {
						return h("div", { className: "dsh-card-error", key: "presentation-warning-" + index }, warning);
					}),
					h("section", { className: "dsh-tavern-status-section" },
						h("div", { className: "dsh-tavern-status-label" }, "正则加载不对？前端美化不对？内容生成不对？"),
						h("div", { className: "dsh-tavern-debug-panel" },
							h("button", { className: "dsh-tavern-debug-open", disabled: debugBusy || !latestDebugTurn, onClick: openDebugger }, debugBusy ? "正在打开创作助手…" : "交给创作助手调试")
						)
					),

					h("section", { className: "dsh-tavern-status-section" },
						h("div", { className: "dsh-tavern-status-label" }, "Guide（注入上下文）"),
						h("div", { className: "dsh-tavern-guide-list" },
							(view.guides || []).length ? (view.guides || []).map(function (guide, index) {
								return h("div", { key: guide.id || index, className: "dsh-tavern-guide-item" },
									h("div", { className: "dsh-tavern-guide-text" }, guide.text),
									h("button", { className: "dsh-tavern-worldbook-del", disabled: guideBusy, onClick: function () { removeGuide(guide.id); } }, "删除")
								);
							}) : h("div", { className: "dsh-tavern-status-empty" }, "暂无 Guide。添加后会自动注入正文和候选项生成。")
						),
						h("div", { className: "dsh-tavern-guide-actions" },
							h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { props.openStyleTab("dsh-tavern:guide-library"); } }, "打开 Guide 库 ↗"),
							h("button", { type: "button", className: "dsh-tavern-btn", disabled: guideBusy || !(view.guides || []).length, onClick: saveGuideLibrary }, "保存到 Guide 库")),
						guideNotice ? h("p", { role: "status", className: "dsh-tavern-settings-desc" }, guideNotice) : null,
						h("div", { className: "dsh-tavern-guide-add" },
							h("textarea", { className: "dsh-tavern-regen-input", ref: guideInputRef, rows: 2, value: guideDraft, placeholder: "例如：多用短句，多写心理活动，对话不要超过三句", onChange: function (e) { setGuideDraft(e.target.value); } }),
							h("button", { className: "dsh-card-primary", disabled: guideBusy || guideDraft.trim() === "", onClick: addGuide }, guideBusy ? "保存中…" : "添加 Guide")
						),
						guideError ? h("div", { className: "dsh-card-error" }, guideError) : null
					),
					h("section", { className: "dsh-tavern-status-section" },
						h("div", { className: "dsh-tavern-character-design-head" },
							h("div", { className: "dsh-tavern-status-label" }, "人物设计档案（" + ((view.characterDesigns && view.characterDesigns.characters || []).length) + "）"),
							h("button", { type: "button", className: "dsh-tavern-btn", disabled: designBusy || designStatus === "running" || Boolean(view.activity && view.activity.busy), onClick: designCharacter },
								designStatus === "running" ? "设计中…" : designStatus === "failed" ? "重试设计" : "设计人物")),
                        designNotice?h("p",{role:"status"},designNotice):null,
                        designPreview?h("div",{"aria-label":"人物设计变更预览"},h("ul",null,designPreview.changes.map((row,i)=>h("li",{key:i},row.path+"："+JSON.stringify(row.before??"（无）")+" → "+JSON.stringify(row.after??"（无）")))),h("button",{disabled:designBusy||!designPreview.changes.length,onClick:adoptDesign},"采用人物设计"),h("button",{disabled:designBusy,onClick:()=>setDesignPreview(null)},"放弃人物预览")):null,
						designStatus === "running" ? h("p", { role: "status", className: "dsh-tavern-settings-desc" }, "正在设计：" + String(view.characterDesignTask.guidance || "").slice(0, 80)) : null,
						designStatus === "done" && (view.characterDesignTask.saved || []).length ? h("p", { role: "status", className: "dsh-tavern-settings-desc" }, "已保存：" + view.characterDesignTask.saved.join("、") + "（同时写进本局世界书的「人物设计 · 名字」条目）") : null,
						designError || designStatus === "failed" ? h("div", { role: "alert", className: "dsh-card-error" }, designError || view.characterDesignTask.error) : null,
						h("div", { className: "dsh-tavern-character-designs" },
							(view.characterDesigns && view.characterDesigns.characters || []).length ? view.characterDesigns.characters.map(function (character, index) {
								const summary = character.identity || character.narrativeRole || "已建立完整人物设计";
								const aliases = Array.isArray(character.aliases) && character.aliases.length ? character.aliases.join("、") : "";
								return h("details", { key: character.name || index, className: "dsh-tavern-character-design" },
									h("summary", null,
										h("span", null,
											h("span", { className: "dsh-tavern-character-design-name" }, character.name),
											h("span", { className: "dsh-tavern-character-design-summary", title: summary }, summary)
									),
									character.updatedAt ? h("time", { className: "dsh-tavern-character-design-meta", dateTime: new Date(character.updatedAt).toISOString() }, characterDesignTime(character.updatedAt)) : h("span", { className: "dsh-tavern-character-design-meta" }, "查看")
								),
									h("div", { className: "dsh-tavern-character-design-body" },
										aliases ? h("div", { className: "dsh-tavern-character-design-row" }, h("b", null, "别名"), h("p", null, aliases)) : null,
										(character.sections || []).map(function (section) {
											return h("div", { key: section.key, className: "dsh-tavern-character-design-row" }, h("b", null, section.label), h("p", null, section.text));
										}),
                                        h(TavernDesignEditor,{sessionId:props.sessionId,view,character,onRemoved:setDesignNotice,blocked:running||designBusy||designStatus==="running"||view.activity?.busy})
									)
								);
							}) : h("div", { className: "dsh-tavern-status-empty" }, "后台发现重要人物需要补全设计后，档案会自动出现在这里。")
						)
					),
					h("section", { className: "dsh-tavern-status-section" },
						h("div", { className: "dsh-tavern-status-label" }, "人物姿势"),
						view.posture ? h("div", { className: "dsh-tavern-status-now" }, view.posture) : h("div", { className: "dsh-tavern-status-empty" }, "等待第一轮状态结算")
					),
					h("section", { className: "dsh-tavern-status-section dsh-tavern-style-guide", "aria-label": "调整文风" },
						h("div", { className: "dsh-tavern-style-title" }, "想调整文风？"),
						h("button", { type: "button", onClick: function () { guideInputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); guideInputRef.current?.focus({ preventScroll: true }); } }, h("span", null, "1. 当前故事"), h("small", null, "通过 Guide 调整后续写法")),
						h("button", { type: "button", onClick: function () { props.openStyleTab("dsh-tavern:user-profile"); } }, h("span", null, "2. 长期偏好"), h("small", null, "在用户画像中设置新游戏偏好")),
						h("button", { type: "button", disabled: running, onClick: function () { window.dispatchEvent(new CustomEvent("dsh-tavern-adjust-card-style", { detail: { card: view.card } })); } }, h("span", null, "3. 这张人物卡"), h("small", null, "交给创作助手修改，再应用到当前游戏")),
						h("button", { type: "button", onClick: function () { props.openStyleTab("dsh-tavern:presets"); } }, h("span", null, "4. 导入预设"), h("small", null, "已有喜欢的预设？前往预设库"))
					)
				)
			);
		}

		function TavernCardAppDock(props) {
			const slotRef = React.useRef(null);
			const controllerRef = React.useRef(null);
			const presence = React.useSyncExternalStore(tavernCardAppPresence.subscribe, tavernCardAppPresence.inspect);
			React.useEffect(function () {
				if (!slotRef.current) return;
				const controller = createTavernCardAppDock({ document: document, slot: slotRef.current, sessionId: props.sessionId, onChange: tavernCardAppPresence.change });
				controllerRef.current = controller;
				return function () { controllerRef.current = null; controller.dispose(); };
			}, [props.sessionId]);
			return React.createElement("section", { className: "dsh-tavern-status-section dsh-tavern-card-app-section", hidden: !presence.attached },
				React.createElement("div", { className: "dsh-tavern-card-app-head" },
					React.createElement("div", { className: "dsh-tavern-status-label" }, "人物卡应用"),
					React.createElement("button", { className: "dsh-tavern-btn", disabled: !presence.attached, onClick: function () { if (controllerRef.current) controllerRef.current.open(); } }, presence.attached ? "打开手机" : "恢复中…")
				),
				presence.recovering ? React.createElement("div", { className: "dsh-tavern-card-app-recovering", role: "status" }, "正在恢复人物卡应用…") : null,
				React.createElement("div", { ref: slotRef, className: "dsh-tavern-card-app-slot" })
			);
		}

        function TavernStatusTab(props) {
            const subscribeBinding = React.useCallback(listener => props.sessions.list.subscribe(listener), [props.sessions.list]);
            const binding = React.useSyncExternalStore(subscribeBinding, () => props.sessions.binding(props.sessionId), () => props.sessions.binding(props.sessionId));
            const hooks = React.useMemo(function () {
                if (!binding) return null;
                const chat = resolveConversationChatBinding(props.uiConversation, binding);
                const subscribeSession = listener => binding.session.subscribe(listener), subscribeChat = listener => chat.subscribe(listener);
                return {
                    useSession: selector => React.useSyncExternalStore(subscribeSession, () => selector(binding.session.getSnapshot()), () => selector(binding.session.getSnapshot())),
                    useChat: selector => React.useSyncExternalStore(subscribeChat, () => selector(chat.getSnapshot()), () => selector(chat.getSnapshot()))
                };
            }, [binding, props.uiConversation]);
            const h = React.createElement;
            if (!hooks) return h("aside", { className: "dsh-tavern-status" }, h("div", { className: "dsh-tavern-status-empty" }, "正在连接当前会话…"));
            return h(TavernStatusPanel, { key: props.sessionId, sessionId: props.sessionId, useSession: hooks.useSession, useChat: hooks.useChat, executeSlash: props.executeSlash, openStyleTab: props.openStyleTab });
        }
		const candidatePanel = { value: null, listeners: new Set() };
		function setCandidatePanel(value) {
            if (value) {
                const previous = candidatePanel.value;
                const sameChoices = previous && previous.sessionId === value.sessionId && previous.messageId === value.messageId && previous.phase === value.phase && JSON.stringify(previous.choices) === JSON.stringify(value.choices);
                value = Object.assign({}, value, { expanded: value.expanded ?? (sameChoices ? previous.expanded : value.phase === "error") });
            }
			candidatePanel.value = value;
			candidatePanel.listeners.forEach(function (listener) { listener(value); });
			return value;
		}
		function useCandidatePanel() {
			return React.useSyncExternalStore(subscribeCandidatePanel, candidatePanelSnapshot, candidatePanelSnapshot);
		}
		function subscribeCandidatePanel(listener) {
			candidatePanel.listeners.add(listener);
			return function () { candidatePanel.listeners.delete(listener); };
		}
		function candidatePanelSnapshot() { return candidatePanel.value; }
		function readyCandidatePanel(sessionId, messageId, candidates) {
			const value = candidates && typeof candidates === "object" ? candidates : {};
			return {
				sessionId: sessionId,
				messageId: messageId,
				phase: "ready",
				choices: Array.isArray(value.choices) ? value.choices : [],
				traceSessionId: String(value.traceSessionId || ""),
				traceMode: value.traceMode === "continuable" ? "continuable" : "one-shot",
				error: ""
			};
		}
		function candidateRequestId() { return "candidate-request-" + Date.now() + "-" + Math.random().toString(36).slice(2); }
		async function submitCandidateTask(sessionId, messageId, guidance) {
			const requestId = candidateRequestId();
			let lastError = null;
			for (let attempt = 0; attempt < 3; attempt += 1) {
				const controller = new AbortController();
				const timer = window.setTimeout(function () { controller.abort(); }, 15000);
				try {
					const result = await rpc("submitTask", { kind: "candidate", requestId: requestId, messageId: messageId, guidance: guidance || "" }, sessionId, { signal: controller.signal });
					const view = coordinationView(result, sessionId);
					tavernCoordination.invalidate(sessionId);
					return view.task;
				} catch (error) {
					lastError = error;
					const message = String(error && error.message || "");
					if (!controller.signal.aborted && !(error && error.name === "AbortError") && !/failed to fetch|networkerror|signal timed out|signal is aborted/i.test(message)) throw error;
				} finally { window.clearTimeout(timer); }
				await new Promise(function (resolve) { window.setTimeout(resolve, 250); });
			}
			tavernCoordination.invalidate(sessionId);
            // A timed out HTTP reply does not cancel an admitted durable task.
            const recovered=await rpc("syncSession",{requestId:requestId,kind:"candidate"},sessionId);
            const recoveredView=coordinationView(recovered,sessionId);
            if(recoveredView.task&&recoveredView.task.requestId===requestId){tavernCoordination.invalidate(sessionId);return recoveredView.task;}
            throw lastError || new Error("尚未确认候选任务是否已接收，请刷新任务状态后再试");
		}

		const regenPanel = { value: null, listeners: new Set() };
		function setRegenPanel(value) {
			regenPanel.value = value;
			regenPanel.listeners.forEach(function (listener) { listener(value); });
		}
		function useRegenPanel() {
			const [value, setValue] = React.useState(regenPanel.value);
			React.useEffect(function () { regenPanel.listeners.add(setValue); return function () { regenPanel.listeners.delete(setValue); }; }, []);
			return value;
		}

		// Upstream Guide library (2a5aea0d and follow-ups): plans saved from a game's guides, loaded
		// into the current game (appended, duplicates skipped), renamed, edited and deleted here.
		function GuideLibraryTab(props) {
			const h = React.createElement;
			const sessionId = props.scope?.sessionId;
			const [editing, setEditing] = React.useState(null);
			const [drafts, setDrafts] = React.useState([]);
			const [items, setItems] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [notice, setNotice] = React.useState("");
			const [error, setError] = React.useState("");
			const askConfirm = useTavernConfirm(sessionId);
			async function refresh() {
				setError("");
				try { setItems((await rpc("listGuideLibrary", {}, sessionId)).items); }
				catch (err) { setError(String(err.message || err)); }
			}
			React.useEffect(function () {
				refresh();
				const onData = event => { if (tavernDataChangeAffects(event, ["guide-library"], "guide-library")) refresh(); };
				window.addEventListener("dsh-tavern-data-changed", onData);
				return () => window.removeEventListener("dsh-tavern-data-changed", onData);
			}, [sessionId]);
			async function run(work, done) {
				setBusy(true); setError(""); setNotice("");
				try { await work(); setNotice(done); }
				catch (err) { setError(String(err.message || err)); }
				finally { setBusy(false); }
			}
			function load(id) {
				return run(async () => { await rpc("loadGuideLibrary", { id }, sessionId); liveTavernView.invalidate(sessionId); }, "已加载到本局，保留已有 Guide 并跳过重复内容。");
			}
			function update(item, patch) {
				return run(async () => { await rpc("updateGuideLibrary", { id: item.id, expected: item, ...patch }, sessionId); setEditing(null); await refresh(); notifyTavernDataChanged(["guide-library"], "guide-library"); }, "已保存到 Guide 库，已加载到游戏的 Guide 不变。");
			}
			async function remove(item) {
				if (!(await askConfirm("删除 Guide 方案“" + item.name + "”吗？\n已加载到游戏的 Guide 不受影响。"))) return;
				await run(async () => { await rpc("deleteGuideLibrary", { id: item.id, expected: item }, sessionId); await refresh(); notifyTavernDataChanged(["guide-library"], "guide-library"); }, "已从 Guide 库删除该方案。");
			}
			async function rename(item) {
				const name = await askTavernText({ title: "重命名 Guide 方案", initialValue: item.name, maxLength: 80 });
				if (name && name !== item.name) await update(item, { name });
			}
			return h("div", { className: "dsh-tavern-user-profile dsh-tavern-guide-library-tab" },
				h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, "Guide 库"), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: refresh }, "刷新")),
				h("div", { className: "dsh-tavern-user-profile-body" },
					h("p", { className: "dsh-tavern-settings-desc" }, "Guide 会注入模型上下文，用来引导剧情走向和文风。在酒馆状态的 Guide 区把本局 Guide 保存为方案，在这里加载到当前游戏。加载会追加到本局，不替换已有 Guide。"),
					error ? h("p", { role: "alert" }, error) : null,
					notice ? h("p", { role: "status" }, notice) : null,
					items === null ? h("p", null, "正在读取 Guide 库…") : !items.length ? h("p", { className: "dsh-tavern-status-empty" }, "暂无方案。可在酒馆状态的 Guide 区保存本局 Guide。") : items.map(item =>
						h("section", { key: item.id, className: "dsh-tavern-guide-library" },
							h("div", { className: "dsh-tavern-guide-heading" }, h("h3", null, item.name), h("button", { className: "dsh-tavern-btn", disabled: busy || !!editing, onClick: () => rename(item) }, "重命名")),
							editing?.id === item.id ? h("div", { className: "dsh-tavern-guide-editor" },
								h("p", { className: "dsh-tavern-settings-desc" }, "可增加、删除或修改 Guide，点击保存修改后生效。"),
								drafts.map((text, index) => h("div", { key: index },
									h("label", null, "Guide " + (index + 1), h("textarea", { className: "dsh-tavern-regen-input", rows: 3, value: text, maxLength: 2000, disabled: busy, onChange: event => setDrafts(drafts.map((value, n) => n === index ? event.target.value : value)) })),
									h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => setDrafts(drafts.filter((_, n) => n !== index)) }, "删除这条 Guide"))),
								h("div", { className: "dsh-tavern-guide-actions" },
									h("button", { className: "dsh-tavern-btn", disabled: busy || drafts.length >= 20, onClick: () => setDrafts([...drafts, ""]) }, "添加 Guide"),
									h("button", { className: "dsh-tavern-btn", disabled: busy || !drafts.length || drafts.some(text => !text.trim()), onClick: () => update(editing, { guides: drafts }) }, "保存修改"),
									h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => setEditing(null) }, "取消")))
								: h(React.Fragment, null,
									h("details", null, h("summary", null, "查看 Guide（" + item.guides.length + " 条）"), item.guides.map((text, index) => h("p", { key: index, className: "dsh-tavern-guide-text" }, text))),
									h("div", { className: "dsh-tavern-guide-actions" },
										h("button", { className: "dsh-tavern-btn primary", disabled: busy || !!editing || !sessionId, onClick: () => load(item.id) }, "加载到本局"),
										h("button", { className: "dsh-tavern-btn", disabled: busy || !!editing, onClick: () => { setEditing(item); setDrafts([...item.guides]); setError(""); setNotice(""); } }, "修改"),
										h("button", { className: "dsh-tavern-btn danger", disabled: busy || !!editing, onClick: () => remove(item) }, "删除方案")))))));
		}

		const candidateGuidePanel = { value: null, listeners: new Set() };
		function setCandidateGuidePanel(value) {
			candidateGuidePanel.value = value;
			candidateGuidePanel.listeners.forEach(function (listener) { listener(value); });
		}
		function useCandidateGuidePanel() {
			const [value, setValue] = React.useState(candidateGuidePanel.value);
			React.useEffect(function () { candidateGuidePanel.listeners.add(setValue); return function () { candidateGuidePanel.listeners.delete(setValue); }; }, []);
			return value;
		}

		async function submitBodyRegeneration(sessionId, panel, guidance) {
			const res = await rpc("regenBody", { guidance: String(guidance || "").trim(), expectedTurn: panel.turn }, sessionId);
			applyBodyRegenerationResult({ liveTavernView: liveTavernView, historyProjection: historyProjection, sessionId: sessionId, view: res.view, tail: panel.tail });
			setCandidatePanel(null);
		}

		function CandidateAction(props) {
			const [busy, setBusy] = React.useState(false);
			const candidatePanelState = useCandidatePanel();
			const regenPanelState = useRegenPanel();
			const sessionMode = useTavernSessionMode(props.sessionId);
			const submitting = props.useInput(tavernComposerSubmitting);
			const frontRunning = props.useSession(function (snapshot) { return snapshot.running === true; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const rollbackViewState = useLiveTavernView(props.sessionId, String(frontRunning) + ":" + String(latestMessageId || ""));
			const activityState = useTavernCoordination(props.sessionId, String(frontRunning) + ":" + String(latestMessageId || ""));
			const activity = describeTavernActivity(activityState.view && activityState.view.activity);
			const settlementActive = activity.role === "settlement" && (activity.phase === "pending" || activity.phase === "running");
			const canRollback = rollbackViewState.view && rollbackViewState.view.canRollback === true;
			const candidateTask = activityState.view && activityState.view.task;
			const taskForMessage = candidateTask && candidateTask.kind === "candidate" && candidateTask.input && String(candidateTask.input.messageId || "") === String(props.messageId || "") ? candidateTask : null;
			const taskBusy = !!(taskForMessage && taskForMessage.busy);
			const regenBusy = regenPanelState !== null && regenPanelState.sessionId === props.sessionId && regenPanelState.phase === "loading";
			const projectedTaskRef = React.useRef("");
			React.useEffect(function () {
				if (props.messageId !== latestMessageId || frontRunning || submitting || !taskForMessage) {
					if (projectedTaskRef.current && activityState.view) {
						projectedTaskRef.current = "";
						const shown = candidatePanelSnapshot();
						if (shown?.sessionId === props.sessionId && shown.messageId === props.messageId) setCandidatePanel(null);
					}
					return;
				}
				const projection = String(taskForMessage.taskId || "") + ":" + String(taskForMessage.version || 0) + ":" + String(taskForMessage.status || "");
				if (projectedTaskRef.current === projection) return;
				projectedTaskRef.current = projection;
				if (taskForMessage.busy) {
					setCandidatePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "loading", choices: [], error: "" });
					return;
				}
				if (taskForMessage.status === "succeeded" && taskForMessage.result && taskForMessage.result.candidates) {
					setCandidatePanel(readyCandidatePanel(props.sessionId, props.messageId, taskForMessage.result.candidates));
					setCandidateGuidePanel(null);
					return;
				}
				if (taskForMessage.terminal) {
					setCandidatePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "error", choices: [], error: String(taskForMessage.error || "候选生成未完成") });
				}
			}, [props.sessionId, props.messageId, latestMessageId, frontRunning, submitting, activityState.view && Boolean(taskForMessage), taskForMessage && taskForMessage.taskId, taskForMessage && taskForMessage.version, taskForMessage && taskForMessage.status]);
			const reconciledActivityRef = React.useRef("");
			React.useEffect(function () {
				if (!activityState.view || activity.busy) return;
				const revision = activity.phase + ":" + String(activityState.view.updatedAt || 0);
				if (reconciledActivityRef.current === revision) return;
				reconciledActivityRef.current = revision;
				liveTavernView.invalidate(props.sessionId);
				if (typeof props.refreshSessions === "function") Promise.resolve(props.refreshSessions()).catch(function () {});
			}, [props.sessionId, props.refreshSessions, activity.phase, activity.busy, activityState.view && activityState.view.updatedAt]);
			async function generate(force, guidance) {
				if (busy || activity.busy || frontRunning || submitting) return;
				setBusy(true);
				const pendingPanel = setCandidatePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "loading", choices: [], error: "" });
				try {
					await submitCandidateTask(props.sessionId, props.messageId, guidance);
				} catch (err) {
					tavernErrorHub.report("候选项生成", err);
					if (candidatePanelSnapshot() === pendingPanel)
						setCandidatePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "error", choices: [], error: String(err && err.message || err) });
				}
				finally { setBusy(false); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
			}
			function regenerationPanelFor(event, phase) {
				const tail = event && event.currentTarget ? event.currentTarget.closest('[data-chat-flow-kind="turn-tail"]') : null;
				return { sessionId: props.sessionId, turn: rollbackViewState.view?.latestAssistantTurn, messageId: props.messageId, phase: phase, guidance: "", text: "", error: "", tail: tail };
			}
			function openRegeneration(event) {
				if (!canRollback || submitting || frontRunning || (activity.busy && !settlementActive) || regenBusy) return;
				setCandidatePanel(null);
				setRegenPanel(regenerationPanelFor(event, "input"));
			}
			const h = React.createElement;
			const isScript = sessionMode === "script";
			const hasReadyPanel = candidatePanelState !== null && candidatePanelState.sessionId === props.sessionId && candidatePanelState.messageId === props.messageId && candidatePanelState.phase === "ready";
			const hasLoadingPanel = candidatePanelState !== null && candidatePanelState.sessionId === props.sessionId && candidatePanelState.messageId === props.messageId && candidatePanelState.phase === "loading";
			if (submitting || frontRunning || !isPlayMode(sessionMode) || latestMessageId !== props.messageId) return null;
			return h(React.Fragment, null,
				h("button", { className: "dsh-tavern-choice-trigger", disabled: busy || taskBusy || activity.busy || settlementActive || regenBusy, title: settlementActive ? "当前正文正在后台结算，请等待完成" : (activity.busy ? activity.blockReason : (hasReadyPanel ? "重新生成候选项（可先填写意见）" : (isScript ? "手动生成候选项；由于跟随剧本，只有一个推荐候选项" : "手动生成候选项"))), onClick: function () {
					setRegenPanel(null);
					if (hasReadyPanel) {
						const previous = candidatePanelState;
						setCandidatePanel(null);
						setCandidateGuidePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "input", error: "", previous: previous });
					} else {
						generate(false);
					}
				} }, settlementActive ? "后台结算中…" : (activity.busy ? activity.label : ((busy || taskBusy) ? "生成中…" : (hasReadyPanel ? "重新生成候选项" : "生成候选项")))),
				canRollback ? h("button", { className: "dsh-tavern-choice-trigger", disabled: frontRunning || (activity.busy && !settlementActive) || regenBusy, title: settlementActive ? "重新生成将取消当前正文的后台结算" : (activity.busy ? activity.blockReason : "可选择填写意见，再重新生成并替换当前正文"), onClick: openRegeneration }, regenBusy ? "重生成中…" : "重新生成正文") : null
			);
		}

		function tavernComposerSubmitting(snapshot) {
			return ["adjudicating", "submitting", "sending"].includes(snapshot?.phase);
		}

		function TavernRollbackAction(props) {
            const askConfirm = useTavernConfirm([props.sessionId,props.scope?.sessionId,props.cardPath,props.path,props.card?.path,props.view?.card?.path,props.record?.source?.path,props.record?.source?.cardPath].join("\n"));
			const [rolling, setRolling] = React.useState(false);
			const regenPanelState = useRegenPanel();
			const submitting = props.useInput(tavernComposerSubmitting);
			const frontRunning = props.useSession(function (snapshot) { return snapshot.running === true; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const rollbackViewState = useLiveTavernView(props.sessionId, "rollback:" + String(frontRunning) + ":" + String(latestMessageId || ""));
			const activityState = useTavernCoordination(props.sessionId, "rollback:" + String(frontRunning) + ":" + String(latestMessageId || ""));
			const activity = describeTavernActivity(activityState.view && activityState.view.activity);
			const settlementActive = activity.role === "settlement" && (activity.phase === "pending" || activity.phase === "running");
			const canRollback = rollbackViewState.view && rollbackViewState.view.canRollback === true;
			const regenBusy = regenPanelState !== null && regenPanelState.sessionId === props.sessionId && regenPanelState.phase === "loading";
			const blocked = rolling || frontRunning || regenBusy || activity.busy || settlementActive;
			async function rollback() {
				if (!canRollback || blocked) return;
				setRolling(true);
				try {
					const { preview } = await rpc("getRollbackPreview", {}, props.sessionId);
					const expectedTurn = preview.expectedTurn;
					const characters = (preview.characters || []).map(function (item) { return "• " + item.name + "：" + (item.action === "remove" ? "撤回新增档案" : "恢复旧版档案"); });
					const characterNotice = characters.length ? "\n受影响人物档案：\n" + characters.join("\n") : "\n人物档案无变化。";
					if (!(await askConfirm("回退第 " + (expectedTurn || "当前") + " 轮？\n将删除你最近一次输入和这段 LLM 输出，并同步回退故事状态、剧本游标、人物档案与本局私有世界书。回退点之后的手动设计也会撤回。" + characterNotice))) return;
					const result = await rpc("rollbackTurn", { expectedTurn, expectedCharacterDesignStamp: preview.characterDesignStamp }, props.sessionId);
					historyProjection.rolledBack(props.sessionId, result && result.view);
					setCandidatePanel(null);
					setRegenPanel(null);
					setCandidateGuidePanel(null);
					notifyTavernDataChanged(["sessions"], "play-controls");
					if (result && result.view && result.view.rollbackWarning) tavernErrorHub.report("回退提示", new Error(result.view.rollbackWarning));
				} catch (err) {
					tavernErrorHub.report("回退本轮", err);
				} finally { setRolling(false); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
			}
			if (!canRollback || submitting || frontRunning) return null;
			return React.createElement("button", { className: "danger", role: "menuitem", disabled: blocked, title: blocked ? "请等待当前生成或后台处理完成后再回退" : "删除最近一次用户输入和这段 LLM 输出", onClick: rollback }, rolling ? "回退中…" : "回退本轮");
		}

		const bodyEditPanel = { value: null, listeners: new Set() };
		function setBodyEditPanel(value) {
			bodyEditPanel.value = value;
			bodyEditPanel.listeners.forEach(function (listener) { listener(value); });
		}
		function useBodyEditPanel() {
			const [value, setValue] = React.useState(bodyEditPanel.value);
			React.useEffect(function () { bodyEditPanel.listeners.add(setValue); return function () { bodyEditPanel.listeners.delete(setValue); }; }, []);
			return value;
		}
        async function openProsePanel(sessionId) {
            const {edit}=await rpc("getBodyEdit",{},sessionId);
            setRegenPanel(null); setCandidatePanel(null); setCandidateGuidePanel(null);
            setBodyEditPanel({sessionId,edit,texts:edit.parts.filter(p=>p.kind==="text").map(p=>p.text),busy:false,error:""});
        }
		function TavernEditBodyAction(props) {
			const [busy, setBusy] = React.useState(false);
			const running = props.useSession(function (snapshot) { return snapshot.running === true; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const live = useLiveTavernView(props.sessionId, "edit:" + String(running) + ":" + String(latestMessageId));
			const coordination = useTavernCoordination(props.sessionId, String(running));
			const activity = describeTavernActivity(coordination.view && coordination.view.activity);
			const editingBlocked = busy || running || activity.busy || ["pending", "running", "waiting-runtime"].includes(live.view?.settleStatus);
			async function openEditor() {
				if (editingBlocked) return;
				setBusy(true);
				try {
					await openProsePanel(props.sessionId);
				} catch (error) { tavernErrorHub.report("编辑正文", error); }
				finally { setBusy(false); }
			}
			if (!live.view || !live.view.canRollback) return null;
			return React.createElement("button", { role: "menuitem", disabled: editingBlocked, title: editingBlocked ? "请等待正文生成或后台结算完成" : undefined, onClick: openEditor }, busy ? "读取中…" : "编辑正文");
		}
		function BodyEditPanel(props) {
			const panel = useBodyEditPanel();
			const running = props.useSession(function (snapshot) { return snapshot.running === true; });
			const h = React.createElement;
			if (!panel || panel.sessionId !== props.sessionId) return null;
            function selectEdits(base,edits,selected) {
                const texts=base.slice();
                for(let i=edits.length-1;i>=0;i--){
                    if(!selected[i])continue;
                    const e=edits[i], text=texts[e.part];
                    texts[e.part]=text.slice(0,e.start)+e.after+text.slice(e.end);
                }
                return texts;
            }
            function reviewSelection(selected){
                setBodyEditPanel({...panel,selected,texts:selectEdits(panel.base,panel.suggestions,selected)});
            }
            async function suggest(){
                const guidance=await askTavernText({title:"精修要求",placeholder:"例如：收紧重复描写，保留人物对白",maxLength:2000});
                if(guidance===null||guidance===undefined)return;
                const request={...panel,busy:true,error:""};
                setBodyEditPanel(request);
                try{
                    const {proposal}=await rpc("previewCreativePlay",{kind:"polish",texts:panel.texts,guidance},props.sessionId);
                    if(bodyEditPanel.value===request){
                        const selected=proposal.map(()=>true);
                        setBodyEditPanel({...panel,base:panel.texts,suggestions:proposal,selected,texts:selectEdits(panel.texts,proposal,selected),compare:true,error:""});
                    }
                }catch(e){if(bodyEditPanel.value===request)setBodyEditPanel({...panel,error:e.message});}
            }
			async function save(polish,undo) {
				setBodyEditPanel(Object.assign({}, panel, { busy: true, error: "" }));
				try {
					const result = await rpc(undo===true?"undoProsePolish":"saveBodyEdit", { token: panel.edit.token, texts: panel.texts, polish:polish===true }, props.sessionId);
					liveTavernView.setView(props.sessionId, result.view);
					notifyTavernDataChanged(["sessions"], "play-controls");
					tavernCoordination.invalidate(props.sessionId);
					setBodyEditPanel(null);
				} catch (error) { setBodyEditPanel(Object.assign({}, panel, { busy: false, error: String(error.message || error) })); }
			}
			let textIndex = 0;
			return h("div", { className: "dsh-tavern-question", role: "region", "aria-label": "编辑正文" },
				h("div", { className: "dsh-tavern-question-head" }, h("span", null, "编辑正文")),
				panel.error ? h("div", { className: "dsh-tavern-choice-error", role: "alert" }, panel.error) : null,
				h("div", { style: { maxHeight: "50vh", overflowY: "auto" } },
                    panel.suggestions?h("div",{"aria-label":"逐项精修建议"},panel.suggestions.length?panel.suggestions.map((edit,i)=>h("label",{key:i,className:"dsh-sp-field"},h("input",{type:"checkbox",disabled:panel.busy,checked:panel.selected[i],onChange:e=>reviewSelection(panel.selected.map((on,n)=>i===n?e.target.checked:on))}),h("span",null,h("del",null,edit.before)," → ",h("ins",null,edit.after),h("small",null," · "+edit.reason)))):h("p",null,"未提出修改。")):null,
                    panel.edit.parts.map(function (part, index) {
					if (part.kind === "html") return h("div", { key: index, className: "dsh-tavern-question-sub" }, "HTML 内容保持原样");
					if (part.kind !== "text") return null;
					const current = textIndex++;
					return h("div",{key:index},panel.compare?h("div",null,h("b",null,"原文"),h("pre",{style:{whiteSpace:"pre-wrap"}},part.text),h("b",null,"精修稿"),h("button",{disabled:panel.busy,onClick:()=>setBodyEditPanel({...panel,suggestions:null,texts:panel.texts.map((v,i)=>i===current?part.text:v)})},"此段保留原文")):null,h("textarea", { className: "dsh-tavern-regen-input", "aria-label": "正文文本 " + (current + 1), rows: Math.min(12, Math.max(3, panel.texts[current].split("\n").length)), value: panel.texts[current], disabled: panel.busy, onChange: function (event) {
						const texts = panel.texts.slice(); texts[current] = event.target.value;
						setBodyEditPanel(Object.assign({}, panel, { texts: texts,suggestions:null }));
					} }));
				})),
				h("div", { className: "dsh-tavern-question-foot" },
                    h("button",{disabled:panel.busy||running,onClick:suggest},"生成精修稿"),
                    !panel.compare?h("button",{disabled:panel.busy,onClick:()=>setBodyEditPanel({...panel,compare:true})},"对比精修"):null,
                    panel.edit.canUndo?h("button",{disabled:panel.busy||running,onClick:()=>save(false,true)},"撤销本轮精修"):null,
					h("button", { className: "dsh-tavern-question-primary", disabled: panel.busy || running, onClick: ()=>save(panel.compare===true) }, panel.busy ? "保存中…" : panel.compare?"采用精修":"保存"),
					h("button", { className: "dsh-tavern-question-free", disabled: panel.busy, onClick: function () { setBodyEditPanel(null); } }, "取消")));
		}

        // @include modules/background-wait.js
        // @include modules/task-status.js

		function TavernStopBackgroundAction(props) {
			const [busy, setBusy] = React.useState(false);
			const state = useTavernCoordination(props.sessionId);
			const activity = state.view && state.view.activity;
			if (!activity || !activity.busy) return null;
			async function stop() {
				if (busy) return;
				setBusy(true);
				try {
					const result = await rpc("stopBackground", { operationId: activity.operationId }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
					tavernCoordination.invalidate(props.sessionId);
					if (result.stopped === false) throw new Error("后台任务已变化或已结束，本次未停止其他任务。请查看刷新后的状态。");
				} catch (error) { tavernErrorHub.report("停止后台", error); }
				finally { setBusy(false); }
			}
			return React.createElement("button", { type: "button", className: "dsh-tavern-choice-trigger", role: props.inMenu ? "menuitem" : undefined, disabled: busy, onClick: stop }, busy ? "正在停止…" : "停止后台");
		}

		function TavernMoreActions(props) {
			const [open, setOpen] = React.useState(false);
			const root = React.useRef(null);
            React.useEffect(() => {
                if (open && root.current) return attachTavernMenu(root.current.firstElementChild,root.current.lastElementChild,()=>setOpen(false));
            }, [open]);
			return React.createElement("div", { className: "dsh-tavern-more-actions", ref: root },
				React.createElement("button", { type: "button", className: "dsh-tavern-choice-trigger", "aria-haspopup": "menu", "aria-expanded": open, onClick: function () { setOpen(function (value) { return !value; }); } }, "更多 ▾"),
				React.createElement("div", { className: "dsh-tavern-more-menu", role: "menu", hidden: !open, onClick: function (event) { if(event.target?.closest?.('dialog'))return; if (event.target && event.target.closest && event.target.closest("button:not(:disabled)")) setOpen(false); } },
					React.createElement(TavernStopBackgroundAction, Object.assign({}, props, { inMenu: true })),
					React.createElement(TavernEditBodyAction, props),
                    React.createElement(TavernLatestInputEditor, props),
                    React.createElement(TavernMessageVisibility, { key: 'visibility-' + props.sessionId, sessionId: props.sessionId, opener: root }),
                    React.createElement(TavernAttachmentReader, { key: props.sessionId, sessionId: props.sessionId, opener: root }),
					React.createElement(TavernRollbackAction, props),
					React.createElement(TavernCompactionAction, Object.assign({}, props, { inMenu: true })))
			);
		}

		function CandidateDockActions(props) {
			const address = props.sessions && props.sessions.subagentAddress(props.sessionId);
			const ownerSessionId = address ? address.parentSessionId : props.sessionId;
			const sessionMode = useTavernSessionMode(ownerSessionId);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const running = props.useSession(function (snapshot) { return snapshot.running === true; });
			const live = useLiveTavernView(ownerSessionId, String(running) + ":" + String(latestMessageId || ""));
			const imageTurn = Number(live.view && live.view.latestAssistantTurn) || 0;
			const h = React.createElement;
			if (!sessionMode) return null;
			if (address) return isPlayMode(sessionMode) ? h("div", { className: "dsh-tavern-dock-actions" }, h(TavernStopBackgroundAction, { sessionId: ownerSessionId })) : null;
			return h("div", { className: "dsh-tavern-dock-actions" },
				isPlayMode(sessionMode) && latestMessageId ? React.createElement(CandidateAction, Object.assign({}, props, { messageId: latestMessageId })) : null,
				isPlayMode(sessionMode) && live.view && live.view.releaseCapabilities && live.view.releaseCapabilities.sceneImages ? React.createElement(SceneImageAction, { key: props.sessionId + ":" + imageTurn, sessionId: props.sessionId, turn: imageTurn, running: running }) : null,
				isPlayMode(sessionMode) && live.view ? h(TavernTaskStatus, { key: props.sessionId, sessionId: props.sessionId, view: live.view, running }) : null,
				isPlayMode(sessionMode) ? React.createElement(TavernMoreActions, props) : React.createElement(TavernCompactionAction, props),
                live.view && live.view.contextCompaction && (live.view.contextCompaction.warning || live.view.contextCompaction.operation && live.view.contextCompaction.operation.status === "running") ? h("span", { role: "status", className: "dsh-tavern-settings-desc" }, live.view.contextCompaction.warning || "正在压缩前后台上下文…") : null
			);
		}

		function SupersededTurnErrors(props) {
			const marker = React.useRef(null);
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const state = useLiveTavernView(props.sessionId, "suppression:" + String(latestMessageId || "") + ":" + String(running));
			const turns = state.view && state.view.suppressedDshErrorTurns || [];
			const revision = turns.join(",");
			React.useEffect(function () {
				const root = marker.current && marker.current.closest("[data-conversation-scroll]");
				if (!root) return;
				const projection = createSupersededErrorProjection(root);
				const controls = createTurnErrorControls(root, { sessionId: props.sessionId, storage: window.localStorage });
				const apply = function () { projection.apply(turns); controls.apply(); };
				apply();
				let frame=null;
                const observer = new window.MutationObserver(function(){if(frame===null)frame=window.requestAnimationFrame(function(){frame=null;apply()})});
				observer.observe(root, { childList: true, subtree: true });
				return function () { observer.disconnect(); if(frame!==null)window.cancelAnimationFrame(frame);controls.dispose(); projection.dispose(); };
			}, [props.sessionId, revision]);
			return React.createElement("span", { ref: marker, hidden: true, "data-tavern-error-projection": props.sessionId });
		}
		function TurnHistoryProjection(props) {
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const suppressionState = useLiveTavernView(props.sessionId, "suppression:" + String(latestMessageId || "") + ":" + String(running));
			const [backgroundTurns, setBackgroundTurns] = React.useState([]);
			React.useEffect(function () {
				let disposed = false;
				setBackgroundTurns([]);
				if (!String(props.sessionId || "").startsWith("background-")) return;
				async function refresh() {
					try {
						const result = await rpc("getBackgroundSuppressedTurns", { sessionId: props.sessionId });
						if (!disposed) setBackgroundTurns(result.turns || []);
					} catch (error) { console.warn("后台回退显示刷新失败", error); }
				}
				refresh();
				const stop=tavernSessionSignals?.subscribe(props.sessionId,"tavern-state",refresh);
				return function () { disposed = true;stop?.(); };
			}, [props.sessionId, latestMessageId, running]);
			const foregroundTurns = suppressionState.view && Array.isArray(suppressionState.view.suppressedDshTurns) ? suppressionState.view.suppressedDshTurns : [];
			const suppressedDshTurns = foregroundTurns.concat(backgroundTurns);
			const suppressedDshTurnsRevision = suppressedDshTurns.join(",");
			const regeneratedDshTurns = suppressionState.view && suppressionState.view.regeneratedDshTurns || {};
			const regeneratedDshTurnsRevision = JSON.stringify(regeneratedDshTurns);
			React.useEffect(function () {
				let frame = null;
				function applyProjectionState() {
					frame = null;
					const next = document.querySelector(".dsh-tavern-history-window") || document.querySelector("[data-conversation-scroll]") || document.querySelector("[data-chat-flow]");
                    if (next && next !== observedRoot) { observer.disconnect(); observedRoot = next; observer.observe(next, { childList: true, subtree: true }); }
                    historyProjection.apply(props.sessionId, suppressedDshTurns, regeneratedDshTurns);
				}
				function scheduleProjection() {
					if (frame === null) frame = window.requestAnimationFrame(applyProjectionState);
				}
				scheduleProjection();
				const observer = new window.MutationObserver(scheduleProjection);
                let observedRoot = null;
                observer.observe(document.body, { childList: true, subtree: true });
				return function () { observer.disconnect(); if (frame !== null) window.cancelAnimationFrame(frame); };
			}, [props.sessionId, latestMessageId, running, suppressedDshTurnsRevision, regeneratedDshTurnsRevision]);
			return null;
		}
		function CandidateQuestion(props) {
            const dismissMode = useCandidatePreferences();
			const panel = useCandidatePanel();
            const submitting = props.useInput(tavernComposerSubmitting);
            const draft = props.useInput(snapshot => snapshot.draft);
            const draftRef = React.useRef(draft);
            draftRef.current = draft;
			const sessionMode = useTavernSessionMode(props.sessionId);
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const [selected, setSelected] = React.useState(-1);
            const expanded = Boolean(panel && panel.expanded);
            function setExpanded(value) {
                if (panel) setCandidatePanel(Object.assign({}, panel, { expanded: value }));
            }
            React.useEffect(() => { if (running && panel?.expanded) setExpanded(false); }, [running, panel]);
			React.useEffect(function () {
				setSelected(sessionMode === "script" && panel && Array.isArray(panel.choices) && panel.choices.length === 1 ? 0 : -1);
			}, [panel, sessionMode]);
			if (!isPlayMode(sessionMode) || !panel || panel.sessionId !== props.sessionId || panel.messageId !== latestMessageId || running || submitting) return null;
			if (panel.phase === "error") {
				return React.createElement("div", { className: "dsh-tavern-choice-error dsh-tavern-candidate-error-banner" },
					"候选项生成失败：" + (panel.error || "未知错误") + "。请点上方“生成候选项”重试。"
				);
			}
			const h = React.createElement;
			const count = (panel.choices || []).length;
			const isScript = sessionMode === "script";
			const heading = "接下来的行动";
			const summary = panel.phase === "loading" ? "正在生成…" : (panel.error ? "生成失败" : (isScript ? "1 个候选 · 跟随剧本，只有一个推荐候选项" : count + " 个候选项"));
			return h("div", { className: "dsh-tavern-question dsh-tavern-candidate-question" + (expanded ? "" : " collapsed") },
				h("div", { className: "dsh-tavern-question-head", onClick: function () { setExpanded(!expanded); } }, h("span", null, heading), h("span", { className: "dsh-tavern-question-sub" }, summary), h("button", { className: "dsh-tavern-question-close", title: expanded ? "收起" : "展开", onClick: function (event) { event.stopPropagation(); setExpanded(!expanded); } }, expanded ? "⌃" : "⌄")),
				expanded && panel.phase === "loading" ? h("div", { className: "dsh-tavern-question-sub" }, "正在生成候选项…") : null,
				expanded && panel.error ? h("div", { className: "dsh-tavern-choice-error" }, "候选项生成失败，请点回复下方的“生成候选项”重试") : null,
				expanded ? h("div", { className: "dsh-tavern-question-body" }, (panel.choices || []).map(function (choice, index) {
					const item = choice !== null && typeof choice === "object" ? choice : { type: "action", text: String(choice) };
					const label = item.type === "scene" ? "场景变化" : "人物行为";
					return h("button", { key: index, className: "dsh-tavern-question-option" + (selected === index ? " selected" : ""), onClick: function () { setSelected(index); } },
						h("span", { className: "dsh-tavern-question-radio" }),
						h("span", { className: "dsh-tavern-question-text" },
							h("span", { className: "dsh-tavern-question-tag dsh-tavern-question-tag-" + item.type }, label),
							h("span", null, item.text)
						)
					);
				})) : null,
				expanded && panel.phase === "ready" ? h("button", { className: "dsh-tavern-question-free", onClick: function () {
					window.requestAnimationFrame(function () {
						const input = document.querySelector("[data-composer-card] textarea");
						if (input) input.focus();
					});
				} }, "✎ 自由行动（直接在下方输入）") : null,
				expanded && panel.phase === "ready" && panel.traceSessionId ? h("button", { className: "dsh-tavern-question-free", title: panel.traceMode === "continuable" ? "打开持续存在的后台 Agent" : "打开后台候选任务的推理与工具调用记录", onClick: async function () {
					try {
						await props.navigation.openChild({ parentSessionId: panel.sessionId, childSessionId: panel.traceSessionId, mode: panel.traceMode });
					} catch (err) {
						tavernErrorHub.report("后台 Agent 轨迹", "无法打开后台 Agent 轨迹：" + String(err && err.message || err));
					}
				} }, panel.traceMode === "continuable" ? "查看后台 Agent" : "查看后台候选任务轨迹") : null,
				expanded && panel.phase === "ready" && panel.choices && panel.choices.length ? h("div", { className: "dsh-tavern-question-foot" },
					h("button", { className: "dsh-tavern-question-primary", disabled: selected < 0, onClick: function () {
						if (selected < 0) return;
						const item = panel.choices[selected];
						const choice = item !== null && typeof item === "object" ? item : { type: "action", text: String(item) };
						const marked = choice.type === "scene" ? "【场景变化】" + choice.text : choice.text;
						const current = String(draftRef.current || "");
                        const next = current + (current && !current.endsWith("\n") ? "\n" : "") + marked;
                        draftRef.current = next;
                        props.inputActions.setDraft(next);
                        if (dismissMode !== "after-send") setCandidatePanel(null);
                        setSelected(-1);
					} }, "追加到输入框")
				) : null
			);
		}

		function CandidateGuidePanel(props) {
			const panel = useCandidateGuidePanel();
			const sessionMode = useTavernSessionMode(props.sessionId);
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const requestRef = React.useRef(0);
			React.useEffect(function () { requestRef.current++; return function () { requestRef.current++; }; }, [props.sessionId, latestMessageId]);
			const [guidance, setGuidance] = React.useState("");
			React.useEffect(()=>{setGuidance("")},[props.sessionId,panel?.messageId]);
			const h = React.createElement;
			if (!isPlayMode(sessionMode) || running || !panel || panel.sessionId !== props.sessionId || panel.messageId !== latestMessageId) {
				return null;
			}
			const isScript = sessionMode === "script";
			async function generateGuided() {
				const request = ++requestRef.current;
				const guide = guidance.trim();
				const messageId = panel.messageId;
				setCandidateGuidePanel({ sessionId: props.sessionId, messageId: messageId, phase: "loading", error: "", previous: panel.previous });
				try {
					setCandidatePanel({ sessionId: props.sessionId, messageId: messageId, phase: "loading", choices: [], error: "" });
					await submitCandidateTask(props.sessionId, messageId, guide);
					if (request !== requestRef.current) return;
					setGuidance("");
					setCandidateGuidePanel(null);
				} catch (err) {
					if (request !== requestRef.current) return;
					tavernErrorHub.report("候选项重新生成", err);
					setCandidatePanel(panel.previous || null);
					setCandidateGuidePanel({ sessionId: props.sessionId, messageId: messageId, phase: "input", error: String(err && err.message || err), previous: panel.previous });
				}
			}
			function cancel() {
				requestRef.current++;
				setGuidance("");
				setCandidateGuidePanel(null);
				if (panel.previous) setCandidatePanel(panel.previous);
			}
			const body = panel.phase === "loading"
				? h("div", { className: "dsh-tavern-question-sub" }, "正在重新生成候选项…")
				: h(React.Fragment, null,
					panel.error ? h("div", { className: "dsh-tavern-choice-error" }, panel.error) : null,
					h("textarea", {
						className: "dsh-tavern-regen-input",
						rows: 2,
						value: guidance,
						placeholder: isScript ? "对候选的要求（可选）：例如“侧重角色行动”“直接开新场景”" : "对候选的要求（可选）：例如“多点暧昧动作”“场景换到白天户外”“新场景换一批人物”",
						onChange: function (e) { setGuidance(e.target.value); }
					}),
					h("div", { className: "dsh-tavern-question-foot" },
						h(CandidateGuidanceShortcuts,{guidance,setGuidance}),
						h("button", { className: "dsh-tavern-question-primary", disabled: panel.phase === "loading", onClick: generateGuided }, "按此意见重新生成"),
						h("button", { className: "dsh-tavern-question-free", onClick: cancel }, "取消")
					)
				);
			return h("div", { className: "dsh-tavern-question" },
				h("div", { className: "dsh-tavern-question-head" }, h("span", null, "重新生成候选项"), h("span", { className: "dsh-tavern-question-sub" }, isScript ? "可填写意见；由于跟随剧本，只会重新生成一个推荐候选项" : "可填写意见，行动候选与场景候选通用")),
				body
			);
		}

		const regenGuidance = new Map();
		function RegenPanel(props) {
			const panel = useRegenPanel();
			const sessionMode = useTavernSessionMode(props.sessionId);
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const [guidance, setGuidance] = React.useState(() => regenGuidance.get(props.sessionId) || "");
			const opened = panel && panel.sessionId === props.sessionId && panel.phase === "input";
			React.useEffect(() => { if (opened) setGuidance(regenGuidance.get(props.sessionId) || ""); }, [opened, props.sessionId]);
			const h = React.createElement;
			if (!isPlayMode(sessionMode) || running || !panel || panel.sessionId !== props.sessionId) return null;
			async function generate() {
				const guide = guidance.trim();
				if (guide) regenGuidance.set(props.sessionId, guide); else regenGuidance.delete(props.sessionId);
				setRegenPanel(Object.assign({}, panel, { phase: "loading", error: "" }));
				try {
					await submitBodyRegeneration(props.sessionId, panel, guide);
					setGuidance("");
					setRegenPanel(null);
				} catch (err) {
					tavernErrorHub.report("正文重新生成", err);
					setRegenPanel(Object.assign({}, panel, { phase: "error", error: String(err && err.message || err) }));
				}
			}
			const body = panel.phase === "loading"
				? h("div", { className: "dsh-tavern-question-sub" }, "正在重新生成正文…")
				: h(React.Fragment, null,
						panel.error ? h("div", { className: "dsh-tavern-choice-error" }, panel.error) : null,
						h("textarea", {
							className: "dsh-tavern-regen-input",
							rows: 2,
							value: guidance,
							placeholder: "指导意见（可选）：例如“写得更长，侧重心理描写”",
							onChange: function (e) { setGuidance(e.target.value); }
						}),
						h("div", { className: "dsh-tavern-question-foot" },
							h("button", { className: "dsh-tavern-question-primary", disabled: panel.phase === "loading", onClick: generate }, "生成并替换正文"),
							h("button", { className: "dsh-tavern-question-free", onClick: function () { setGuidance("");setRegenPanel(null); } }, "取消")
						)
					);
			return h("div", { className: "dsh-tavern-question" },
				h("div", { className: "dsh-tavern-question-head" }, h("span", null, "重新生成正文"), h("span", { className: "dsh-tavern-question-sub" }, "生成后直接替换当前正文")),
				body
			);
		}
		function register(input) {
			const ctx = input.ctx;
			const slots = input.slots;
			const uiConversation = ctx.get("uiConversation") || ctx.get("conversation");
			const executeSlash = createTavernFrameSlashExecutor(ctx);
            ctx.effect(()=>ctx.betterSidebar.registerTab({id:'dsh-tavern:usability',title:'快捷与状态编辑',order:8,single:true,createTab:createTavernVisibleSidebarTab('dsh-tavern:usability','快捷与状态编辑'),component:R47UsabilityTab}),'dsh-tavern: usability sidebar tab');
            ctx.effect(()=>ctx.betterSidebar.registerTab({id:'dsh-tavern:memory',title:'剧情记忆与压缩',order:8,single:true,createTab:createTavernVisibleSidebarTab('dsh-tavern:memory','剧情记忆与压缩'),component:R47MemorySettingsTab}),'dsh-tavern: memory settings shortcut');
            ctx.effect(()=>ctx.betterSidebar.registerTab({id:'dsh-tavern:images',title:'场景配图设置',order:8,single:true,createTab:createTavernVisibleSidebarTab('dsh-tavern:images','场景配图设置'),component:R47ImageSettingsTab}),'dsh-tavern: image settings shortcut');
            ctx.effect(()=>slots.inject('conversation.session.header.utilities',()=>slots.register({name:'conversation.session.header.utilities',id:'dsh-tavern-shortcuts',order:80},props=>React.createElement(R47HeaderShortcuts,{open:type=>openTavernSidebarShortcut(ctx.betterSidebar,type,props)}))), 'dsh-tavern: configurable header shortcuts');
			ctx.effect(() => ctx.betterSidebar.registerTab({
				id: "dsh-tavern:status",
				title: "酒馆状态",
				order: 7,
				single: true,
                createTab: createTavernVisibleSidebarTab('dsh-tavern:status','酒馆状态'),
				component: function (props) {
					return React.createElement(TavernStatusTab, { sessions: ctx.sessions, uiConversation: uiConversation, sessionId: props.scope.sessionId, executeSlash: executeSlash, openStyleTab: function (type) { ctx.betterSidebar.openTab({ type: type }, { sessionId: props.scope.sessionId }); } });
				}
			}), "dsh-tavern: Better Sidebar status tab");
			ctx.effect(() => ctx.betterSidebar.registerTab({ id: "dsh-tavern:guide-library", title: "Guide 库", order: 9, single: true, component: GuideLibraryTab }), "dsh-tavern: Better Sidebar guide library tab");
			ctx.effect(() => slots.inject("conversation.session.header.actions", () => slots.register(
				{ name: "conversation.session.header.actions", id: "dsh-tavern-player-name", order: 15 },
				TavernPlayerNameAction
			)), "dsh-tavern: player name header action");
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-tavern-conversation-export", order: 90 },
				function (props) { return React.createElement(TavernConversationExportAction, Object.assign({}, props, { sessions: ctx.sessions })); }
			)), "dsh-tavern: conversation text export utility");
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                {name:"conversation.session.header.utilities",id:"dsh-tavern-immersive",order:85},
                () => React.createElement(TavernImmersiveAction)
            )), "dsh-tavern: immersive header action");
            ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
                { name:"conversation.input.dock",id:"dsh-tavern-creation-hint",order:-140,label:"创作输入说明" },
                TavernCreationInputHint
            )), "dsh-tavern: creation input hint");
            ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-candidate-actions", order: -130, label: "候选项操作" },
				function (props) { return React.createElement(CandidateDockActions, Object.assign({}, props, {
					sessions: ctx.sessions,
					refreshSessions: function () { return typeof ctx.sessions.refresh === "function" ? ctx.sessions.refresh() : Promise.resolve(); },
					executeCompact: function (sessionId) { return ctx.remote.commands.execute(sessionId, "/compact", []); }
				})); }
			)), "dsh-tavern: candidate dock actions");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-question", order: -120, label: "下一步行动" },
				function (props) { return React.createElement(React.Fragment, null,
					React.createElement(SupersededTurnErrors, Object.assign({}, props, { key: props.sessionId })),
					React.createElement(TurnHistoryProjection, Object.assign({}, props, { key: "history:" + props.sessionId })),
					React.createElement(CandidateQuestion, Object.assign({}, props, { sessions: ctx.sessions, navigation: tavernHostNavigationFor(ctx) }))
				); }
			)), "dsh-tavern: candidate question panel");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-candidate-guide", order: -115, label: "重新生成候选项" },
				function (props) { return React.createElement(CandidateGuidePanel, {...props,key:props.sessionId}); }
			)), "dsh-tavern: candidate guide panel");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-regen", order: -110, label: "重新生成正文" },
				function (props) { return React.createElement(React.Fragment, null, React.createElement(RegenPanel, {...props,key:props.sessionId}), React.createElement(BodyEditPanel, props)); }
			)), "dsh-tavern: regen body panel");
		}
		return Object.freeze({ register, openProsePanel });
		}
		const playControlsFeature = createPlayControlsFeatureModule();
		const assistantRendererFeature = createTavernAssistantRendererFeatureModule();

		// @include request-context.js

		const inject = ["slots", "sessions", "uiWorkspace", "workspaces", "layout", "connection", "conversation", "betterSidebar", "remote", "remote.commands", "tavernSessionSignals"];

		function apply(ctx) {
			ctx.effect(() => displayPreferences.start(), "dsh-tavern: global display preferences");
			ctx.effect(() => tavernInteractionDiagnostics.start(), "dsh-tavern: interaction diagnostics");
			ctx.effect(() => syncTavernSubagentCatalogs(ctx.sessions), "dsh-tavern: subagent catalog synchronization");
			const slots = ctx.slots;
			if (slots === undefined) return;
			tavernRetirementNotices.register({ ctx: ctx, slots: slots });
            ctx.effect(() => slots.inject("conversation.view", () => slots.register({
                name: "conversation.view", id: "dsh-tavern:full-context", order: 11,
                label: "完整上下文", inject: sessionId => ({ contextSessionId: sessionId })
            }, FullRequestContextView)), "dsh-tavern: full request context");

			const signals = ctx.tavernSessionSignals;
			if (!signals || typeof signals.subscribe !== "function") throw new Error("DSH Tavern Remote 状态流不可用");
			tavernSessionSignals = signals;
			ctx.effect(function () { return function () { if (tavernSessionSignals === signals) tavernSessionSignals = undefined; }; }, "dsh-tavern: remote session signals");
			ctx.effect(function () { return tavernRuntimeGenerationMonitor.start(); }, "dsh-tavern: runtime generation monitor");
			const retiredTabAttempts = new Set();
			function reconcileLibraryTabTitles() {
				if (!ctx.betterSidebar || typeof ctx.betterSidebar.getSnapshot !== "function" || typeof ctx.betterSidebar.updateTab !== "function") return;
				const snapshot = ctx.betterSidebar.getSnapshot();
				const state = snapshot.state;
				if (!state) return;
				const retiredTabs = [];
				const expectedTitles = {
					"dsh-tavern:user-profile": "用户画像",
					"dsh-tavern:cards": "人物卡库",
					"dsh-tavern:presets": "预设库",
					"dsh-tavern:worldbooks": "世界书库",
					"dsh-tavern:resources": "剧本库"
				};
				function visit(node) {
					if (!node) return;
					if (node.kind === "split") {
						(node.children || []).forEach(visit);
						return;
					}
					(node.tabs || []).forEach(function (tab) {
						if (tab.type === "dsh-tavern:boundary-prompts" || tab.type === "dsh-tavern:bypass-plans") { retiredTabs.push(tab.id); return; }
						const title = expectedTitles[tab.type];
						if (title && tab.title !== title) ctx.betterSidebar.updateTab(tab.id, { title: title });
					});
				}
				visit(state.splits);
				visit(state.bottomSplits);
				if (typeof ctx.betterSidebar.closeTab === "function") retiredTabs.forEach(function (tabId) { const key = String(snapshot.sessionId || "") + ":" + tabId; if (retiredTabAttempts.has(key)) return; retiredTabAttempts.add(key); if(retiredTabAttempts.size>128)retiredTabAttempts.delete(retiredTabAttempts.values().next().value); ctx.betterSidebar.closeTab(tabId, snapshot.sessionId ? { sessionId: snapshot.sessionId } : undefined); });
			}
			function appendMention(sessionId, kind, path, label) {
				try {
					const actx = ctx.sessions.scope(sessionId);
					const conversation = ctx.get("conversation");
					if (!actx || !conversation) throw new Error("当前对话输入框不可用");
					const input = conversation.input.for(actx);
					const safePath = String(path || "").replace(/\\/g, "/").replace(/["\r\n]/g, "");
					const safeLabel = String(label || safePath.split("/").pop() || "世界书").replace(/[\]\r\n]/g, "");
					const mention = kind === "worldbook" ? "@[" + safeLabel + "](tavern-worldbook:" + encodeURIComponent(safePath) + ")" : "@\"" + safePath + "\"";
					const draft = String(input.state.getSnapshot().draft || "");
					input.setDraft(draft.trim() === "" ? mention : draft + (/\s$/.test(draft) ? "" : " ") + mention);
				} catch (err) {
					console.warn("dsh-tavern: resource mention failed", err);
					tavernErrorHub.report("在对话中引用", err);
				}
			}
			function cleanWorkspaceDraft(sessionId) {
				const input = ctx.get("conversation").input.for(ctx.sessions.scope(sessionId));
				let busy = false, stopped = false, unsubscribe = function () {};
				async function clean() {
					const draft = String(input.state.getSnapshot().draft || "");
					const taskStart = draft.indexOf("【卡片任务：");
					if (busy || stopped || !draft.startsWith("【当前 Tavern 资源工作区】") || taskStart < 0) return;
					busy = true;
					try {
						const result = await rpc("getCardTaskPrompt", { task: "edit" }, sessionId);
						const normalize = text => String(text || "").replace(/\s+/g, " ").trim();
						if (!stopped && result.legacyWorkspaceText && normalize(draft.slice(0, taskStart)) === normalize(result.legacyWorkspaceText) && input.state.getSnapshot().draft === draft) input.setDraft(draft.slice(taskStart));
					} catch (error) { tavernErrorHub.report("整理工作区说明", error); }
					finally { busy = false; stopped = true; unsubscribe(); }
				}
				unsubscribe = input.state.subscribe(clean);
				if (stopped) unsubscribe();
				void clean();
				return function () { stopped = true; unsubscribe(); };
			}
			async function injectTaskPrompt(sessionId, task, label, card, hasInitialResources, taskSupplement) {
				const actx = ctx.sessions.scope(sessionId);
				const conversation = ctx.get("conversation");
				if (!actx || !conversation) throw new Error("当前对话输入框不可用");
				const input = conversation.input.for(actx);
				const targetPath = card && card.path ? String(card.path).replace(/\\/g, "/").replace(/["\r\n]/g, "") : "";
				if (task === "gentle") {
					if (!targetPath) throw new Error("温和改写缺少目标人物卡");
					input.setDraft("/tavern-gentle-rewrite\n\n@\"" + targetPath + "\"\n\n将这张人物卡改写为温和副本，减少模型拒绝输出的情况；改完后配置试玩案例，实测验证效果。");
					return;
				}
				if (task === "mvu") {
					if (!targetPath) throw new Error("MVU 转换缺少目标人物卡");
					input.setDraft(
						"/tavern-card-to-mvu\n\n【目标人物卡】\n@\"" + targetPath + "\"\n\n" +
						"把这张人物卡转换为独立的 MVU 版本；保留剧情设定与状态栏视觉风格，同时移除原卡自带的候选项生成提示、按钮、正则和专用脚本，统一使用 DSH Tavern 内置候选项。"
					);
					return;
				}
				if (task === "user-profile") {
					input.setDraft(
						"/tavern-user-profile\n\n通过分批提问了解我的长期游玩与写作偏好。可以提供差异明确的参考选项，也允许我自由回答或跳过；信息足够后形成画像草案让我核对，只有我明确确认后才保存。"
					);
					return;
				}
				const result = await rpc("getCardTaskPrompt", { task: task }, sessionId);
				const draft = String(input.state.getSnapshot().draft || "");
				const supplement = draft + (taskSupplement ? "\n\n" + taskSupplement : "");
				const targetSection = targetPath ? "\n\n【目标人物卡】\n@\"" + targetPath + "\"" : "";
				const resourceSection = hasInitialResources ? (task === "worldbook" || task === "preset" || task === "script" ? "\n\n【编辑目标】\n" : "\n\n【初始剧本】\n") : "";
				const taskText = "【卡片任务：" + label + "】" + targetSection + "\n\n" + String(result && result.text || "").trim() + resourceSection;
				input.setDraft(taskText + supplement);
			}
			playControlsFeature.register({ ctx: ctx, slots: slots });
			assistantRendererFeature.register({ ctx: ctx, slots: slots });
			// Native paging owns its slots; the body renderer owns the 20-round display window.
			ctx.effect(function () {
				return slots.inject("conversation.input.right", function () { return slots.register({
					name: "conversation.input.right",
					id: "dsh-tavern-background-model",
					order: 100
				}, function (props) { return React.createElement(TavernBackgroundModelLabel, Object.assign({}, props, { sessions: ctx.sessions })); }); });
			}, "dsh-tavern: background model label");
			ctx.effect(function () {
				return slots.inject("settings.section", function () { return slots.register({
					name: "settings.section",
					id: "dsh-tavern",
					order: 110,
					label: function () { return "DSH Tavern"; }
				}, TavernSettingsSection); });
			}, "dsh-tavern: settings section");
			ctx.effect(function () {
				const dispose = ctx.betterSidebar.registerTab({ id: "dsh-tavern:system-prompts", title: "系统提示词", order: 5, single: true, component: SystemPromptSidebarTab });
				return function () { if (typeof dispose === "function") dispose(); };
			}, "dsh-tavern: system prompt sidebar tab");
			userPreferenceProfileFeature.register({ ctx: ctx });
			presetLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			migrationWorkbenchFeature.register({ ctx: ctx, slots: slots });
			resourcesLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			worldBookLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			cardLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			ctx.effect(function () {
				reconcileLibraryTabTitles();
				if (typeof ctx.betterSidebar.subscribeState !== "function") return;
				return ctx.betterSidebar.subscribeState(reconcileLibraryTabTitles);
			}, "dsh-tavern: reconcile persisted library tab titles");
			ctx.effect(function () {
				function invalidateLiveView(event) { if (tavernDataChangeAffects(event, ["sessions", "cards", "presets", "worldbooks", "scripts"], "live-view")) liveTavernView.invalidate(); }
				window.addEventListener("dsh-tavern-data-changed", invalidateLiveView);
				return function () { window.removeEventListener("dsh-tavern-data-changed", invalidateLiveView); };
			}, "dsh-tavern: live Tavern view invalidation");
			tavernShellFeature.register({ ctx: ctx, slots: slots, appendMention: appendMention, injectTaskPrompt: injectTaskPrompt, cleanWorkspaceDraft: cleanWorkspaceDraft });
		}

		exports.TavernMessageFrame = TavernMessageFrame;
		exports.TavernPersistentStatusRuntime = TavernPersistentStatusRuntime;
        exports.createTavernDisplayedMessageRegistry = createTavernDisplayedMessageRegistry;
        exports.createTavernDisplayedMessageQueue = createTavernDisplayedMessageQueue;
		exports.createTavernMessageFrameLifecycle = createTavernMessageFrameLifecycle;
        exports.expandSessionViewWire = expandSessionViewWire;
		exports.createTavernScriptExecutionModule = createTavernScriptExecutionModule;
		exports.createTavernScriptSessionOwner = createTavernScriptSessionOwner;
		exports.createMvuBundleLoader = createMvuBundleLoader;
		exports.TavernMvuLoadRecovery = TavernMvuLoadRecovery;
        exports.TavernScriptInitializationNotice = TavernScriptInitializationNotice;
		exports.findTavernQuoteRanges = findTavernQuoteRanges;
        exports.installTavernTextColors = installTavernTextColors;
        exports.TavernColoredMarkdown = TavernColoredMarkdown;
        exports.TavernTextColorSettings = TavernTextColorSettings;
        exports.apply = apply;
		exports.createTurnHistoryProjection = createTurnHistoryProjection;
		exports.createTurnErrorControls = createTurnErrorControls;
		exports.createSupersededErrorProjection = createSupersededErrorProjection;
		exports.inject = inject;
		exports.buildOpeningPreviewDocument = buildOpeningPreviewDocument;
		exports.buildTavernFrameDocument = buildTavernFrameDocument;
		exports.openingPreviewSelection = openingPreviewSelection;
		exports.openingResponseChoices = openingResponseChoices;
		exports.syncTavernSubagentCatalogs = syncTavernSubagentCatalogs;
		exports.createTavernHelperTransport = createTavernHelperTransport;
		exports.createTavernInitializationTiming = createTavernInitializationTiming;
		exports.createTavernHelperEventBus = createTavernHelperEventBus;
		exports.buildTavernHelperScriptDocument = buildTavernHelperScriptDocument;
		exports.createTavernHostStylesheetBridge = createTavernHostStylesheetBridge;
		exports.createTavernPanelRegistry = createTavernPanelRegistry;
		exports.createTavernCardAppPresence = createTavernCardAppPresence;
		exports.createTavernCardAppDock = createTavernCardAppDock;
		exports.createTavernHelperScriptRuntime = createTavernHelperScriptRuntime;
		exports.ensureTavernHostJQuery = ensureTavernHostJQuery;
		exports.ensureTavernHostJQueryUi = ensureTavernHostJQueryUi;
		exports.installTavernTrustedHostFacade = installTavernTrustedHostFacade;
		exports.releaseTavernHostJQueryHandlers = releaseTavernHostJQueryHandlers;
		exports.tavernScriptRuntimeReady = tavernScriptRuntimeReady;
		exports.tavernScriptGeneralReady = tavernScriptGeneralReady;
		exports.clampTavernFrameHeight = clampTavernFrameHeight;
		exports.tavernFrameViewportCap = tavernFrameViewportCap;
		exports.tavernFrameOverlayOpen = tavernFrameOverlayOpen;
		exports.observeTrustedTavernFrameOverlay = observeTrustedTavernFrameOverlay;
		exports.revealTavernFrame = revealTavernFrame;
		exports.createTavernHelperContextUpdate = createTavernHelperContextUpdate;
		exports.applyTavernHelperContextUpdate = applyTavernHelperContextUpdate;
		exports.projectionPartsOf = projectionPartsOf;
		exports.createTavernPreviewWindow = createTavernPreviewWindow;
		exports.tavernStoryTurnForDshTurn = tavernStoryTurnForDshTurn;
		exports.tavernNativeMessageState = tavernNativeMessageState;
		exports.tavernMvuReceiptForTurn = tavernMvuReceiptForTurn;
		exports.tavernUserTextForTurn = tavernUserTextForTurn;
		exports.createTavernFrameSlashExecutor = createTavernFrameSlashExecutor;
		exports.createWorldBookLibraryRefreshModule = createWorldBookLibraryRefreshModule;
		exports.groupWorldBookEditorEntries = groupWorldBookEditorEntries;
		exports.orderWorldBookCatalogItems = orderWorldBookCatalogItems;
		exports.groupPresetEntriesByPhase = groupPresetEntriesByPhase;
		exports.createCardLibraryRefreshModule = createCardLibraryRefreshModule;
		exports.tavernDataChangeAffects = tavernDataChangeAffects;
		exports.createLiveTavernViewModule = createLiveTavernViewModule;
		exports.applyBodyRegenerationResult = applyBodyRegenerationResult;
		exports.createTavernCoordinationEventModule = createTavernCoordinationEventModule;
		exports.describeTavernActivity = describeTavernActivity;
		exports.deleteTavernCards = deleteTavernCards;
		exports.deleteTavernChats = deleteTavernChats;
		exports.createTavernDisplayPreferences = createTavernDisplayPreferences;
		exports.askTavernCardChatRemoval = askTavernCardChatRemoval;
		exports.removeTavernCardChats = removeTavernCardChats;
		exports.groupTavernHistory = groupTavernHistory;
		exports.createPlayWorkspaceResolver = createPlayWorkspaceResolver;
		exports.createSessionListRecoveryModule = createSessionListRecoveryModule;
        exports.createTavernHostNavigation = createTavernHostNavigation;
        exports.tavernCurrentSessionId = tavernCurrentSessionId;
        exports.tavernSubagentCatalog = tavernSubagentCatalog;
		exports.installOpeningHostComposer = installOpeningHostComposer;
        exports.installFrameHostComposer = installFrameHostComposer;
		exports.createConversationLifecycleModule = createConversationLifecycleModule;
		exports.createConversationHostAdapter = createConversationHostAdapter;
		exports.createConversationPrewarmModule = createConversationPrewarmModule;
		exports.resolveConversationChatBinding = resolveConversationChatBinding;
		exports.createResourcesLibraryFeatureModule = createResourcesLibraryFeatureModule;
		exports.createPresetLibraryFeatureModule = createExternalPresetAndBypassPlanFeatureModule;
		exports.createWorldBookLibraryFeatureModule = createWorldBookLibraryFeatureModule;
		exports.createCardLibraryFeatureModule = createCardLibraryFeatureModule;
		exports.createPlayControlsFeatureModule = createPlayControlsFeatureModule;
		exports.createTavernAssistantRendererFeatureModule = createTavernAssistantRendererFeatureModule;
		exports.createTavernShellFeatureModule = createTavernShellFeatureModule;
		exports.tavernOpeningSettingsNeedCollapse = tavernOpeningSettingsNeedCollapse;
		exports.observeTavernOpeningSettings = observeTavernOpeningSettings;
		exports.useTavernOpeningSettings = useTavernOpeningSettings;
		exports.createTavernRuntimeGenerationMonitor = createTavernRuntimeGenerationMonitor;
		return module.exports;
	}
});
