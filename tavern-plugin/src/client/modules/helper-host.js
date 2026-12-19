		// jQuery captures its owning document. Sharing the iframe's instance with
		// the host would still send $('body') into the hidden script iframe.
		function ensureTavernHostJQuery(host) {
			if (host.jQuery && host.jQuery.fn && host.jQuery.fn.jquery) return Promise.resolve();
			const doc = host.document;
			const existing = doc.querySelector('script[data-dsh-tavern-host-jquery]');
			if (existing && existing.tavernReady) return existing.tavernReady;
			const script = doc.createElement('script');
			script.setAttribute('data-dsh-tavern-host-jquery', '');
			script.src = '/api/dsh-tavern/vendor/runtime-assets/jquery/jquery.min.js';
			const previousDollar = host.$;
			script.tavernReady = new Promise(function (resolve, reject) {
				const timer = host.setTimeout(function () { finish(new Error('宿主 jQuery 加载超时')); }, 15000);
				function finish(error) {
					host.clearTimeout(timer);
					script.onload = script.onerror = null;
					script.remove();
					if (error) reject(error); else resolve();
				}
				script.onload = function () {
					if (!host.jQuery || !host.jQuery.fn || !host.jQuery.fn.jquery) return finish(new Error('宿主 jQuery 未初始化'));
					if (previousDollar !== undefined && host.$ === host.jQuery) host.jQuery.noConflict();
					finish();
				};
				script.onerror = function () { finish(new Error('宿主 jQuery 加载失败')); };
			});
			doc.head.appendChild(script);
			return script.tavernReady;
		}

		function ensureTavernHostJQueryUi(host) {
			if (host.jQuery && typeof host.jQuery.fn.draggable === "function") return Promise.resolve();
			const doc = host.document;
			const existing = doc.querySelector('script[data-dsh-tavern-host-jquery-ui]');
			if (existing && existing.tavernReady) return existing.tavernReady;
			const script = doc.createElement('script');
			script.setAttribute('data-dsh-tavern-host-jquery-ui', '');
			script.src = '/api/dsh-tavern/vendor/runtime-assets/jquery-ui/jquery-ui.min.js';
			script.tavernReady = new Promise(function (resolve, reject) {
				const timer = host.setTimeout(function () { finish(new Error('宿主 jQuery UI 加载超时')); }, 15000);
				function finish(error) {
					host.clearTimeout(timer);
					script.onload = script.onerror = null;
					script.remove();
					if (error) reject(error); else resolve();
				}
				script.onload = function () { finish(typeof host.jQuery.fn.draggable === 'function' ? null : new Error('宿主 jQuery UI 未初始化')); };
				script.onerror = function () { finish(new Error('宿主 jQuery UI 加载失败')); };
			});
			doc.head.appendChild(script);
			return script.tavernReady;
		}

		function installTavernTrustedHostFacade(host, frameWindow, priority, options) {
			// Z96: a trusted card's opening calls window.parent.waitGlobalInitialized("Mvu") and then
			// reads and merges window.parent.Mvu, which is the selected script frame's Mvu. Hold that
			// wait until the same frame's view has MVU's initial variables (or MVU is off for the
			// game) and say so on the message frame the player is using. Other names never waited here.
			function createMvuOpeningWait(selectedWindow) {
				return async function (name) {
					const opening = selectedWindow.__dshTavernMvuOpening;
					if (name !== "Mvu" || !opening) return selectedWindow[name];
					if (!opening.ready()) {
						let announce = null;
						try {
							const focused = host.document && host.document.activeElement;
							if (focused && focused.tagName === "IFRAME" && typeof focused.contentWindow.__dshTavernAnnounceMvuWait === "function") announce = focused.contentWindow.__dshTavernAnnounceMvuWait;
						} catch (_) {}
						if (announce) announce(true);
						try { await opening.wait(); } finally { if (announce) announce(false); }
					}
					return selectedWindow.Mvu;
				};
			}
			// A visible mount root supports legacy host detection and panel mounting.
			// Never fake send_textarea: scripts must reach the real composer.
			let chatRoot = host.document && host.document.getElementById('chat');
			if (!chatRoot && host.document && host.document.createElement) {
				chatRoot = host.document.createElement('div');
				chatRoot.id = 'chat';
				chatRoot.tavernCompatibilityOwners = 0;
				host.document.body.appendChild(chatRoot);
			}
			const ownsChatRoot = chatRoot && typeof chatRoot.tavernCompatibilityOwners === 'number';
			if (ownsChatRoot) chatRoot.tavernCompatibilityOwners++;
			// Legacy sorting scripts address the parent document in trusted mode.
			// This hidden select accepts their UI events only; it has no host listeners.
			let sortControl = host.document && host.document.getElementById('world_info_sort_order');
			if (!sortControl && host.document && host.document.createElement) {
				sortControl = host.document.createElement('select');
				sortControl.id = 'world_info_sort_order';
				sortControl.hidden = true;
				const option = host.document.createElement('option');
				option.value = '13';
				option.textContent = '自定义排序';
				sortControl.appendChild(option);
				sortControl.tavernCompatibilityOwners = 0;
				host.document.body.appendChild(sortControl);
			}
			const ownsSortControl = sortControl && typeof sortControl.tavernCompatibilityOwners === 'number';
			if (ownsSortControl) sortControl.tavernCompatibilityOwners++;
			const names = ["SillyTavern", "TavernHelper", "Mvu", "_", "toastr"].concat(options && options.mvuOpening === true ? ["waitGlobalInitialized"] : []);
			const bindings = names.map(function (name) {
				const previous = Object.getOwnPropertyDescriptor(host, name);
				if (previous && !previous.configurable) throw new Error("宿主接口不可替换：" + name);
				const binding = { name: name, previous: previous, active: true, priority: Number(priority) || 0, frameWindow: frameWindow, toastr: name === "toastr" ? frameWindow.toastr : undefined, get: function () {
                    let selected = binding, descriptor = binding.previous;
                    while (descriptor && descriptor.get && descriptor.get.tavernHostBinding) {
                        const older = descriptor.get.tavernHostBinding;
                        if (older.active && older.priority > selected.priority) selected = older;
                        descriptor = older.previous;
                    }
                    if (name === "waitGlobalInitialized") return selected.mvuOpeningWait || (selected.mvuOpeningWait = createMvuOpeningWait(selected.frameWindow));
                    return name === "toastr" ? selected.toastr : selected.frameWindow[name];
                } };
				binding.get.tavernHostBinding = binding;
				return binding;
			});
			for (const binding of bindings) Object.defineProperty(host, binding.name, { configurable: true, get: binding.get });
			let released = false;
			return function () {
				if (released) return;
				released = true;
				if (ownsSortControl && --sortControl.tavernCompatibilityOwners === 0) sortControl.remove();
				if (ownsChatRoot && --chatRoot.tavernCompatibilityOwners === 0) chatRoot.remove();
				for (const binding of bindings) {
					binding.active = false;
					if (Object.getOwnPropertyDescriptor(host, binding.name)?.get !== binding.get) continue;
					let previous = binding.previous;
					while (previous?.get?.tavernHostBinding && !previous.get.tavernHostBinding.active) previous = previous.get.tavernHostBinding.previous;
					if (previous) Object.defineProperty(host, binding.name, previous);
					else delete host[binding.name];
				}
			};
		}

		function releaseTavernHostJQueryHandlers(host, frameWindow) {
			const jq = host.jQuery;
			if (!jq || !jq._data || !jq.event || !frameWindow || !frameWindow.Function) return;
			// Callback realm identifies the retiring script even on shared document
			// targets. Never remove a whole namespace owned by another component.
			const targets = [host, host.document].concat(Array.from(host.document.querySelectorAll('*')));
			for (const target of targets) {
				if (!jq.hasData(target)) continue;
				const events = jq._data(target, 'events') || {};
				for (const handlers of Object.values(events)) {
					for (const entry of Array.from(handlers)) {
						if (entry.handler instanceof frameWindow.Function) {
							jq.event.remove(target, entry.origType + (entry.namespace ? '.' + entry.namespace : ''), entry.handler, entry.selector);
						}
					}
				}
			}
		}
