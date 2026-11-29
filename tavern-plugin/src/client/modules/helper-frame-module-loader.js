function createTavernPreviewWindow(host) {
	// Give card-owned modules a local host without replacing the real RPC parent.
	let scope;
	const methods = new Map();
	scope = new Proxy(host, { get(target, key) {
		if (["parent", "top", "window", "self", "globalThis"].includes(key)) return scope;
		const value = Reflect.get(target, key, target);
		if (["addEventListener", "removeEventListener", "dispatchEvent", "postMessage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "fetch"].includes(key) && typeof value === "function") {
			if (!methods.has(key)) methods.set(key, value.bind(target));
			return methods.get(key);
		}
		return value;
	}, set(target, key, value) { return Reflect.set(target, key, value, target); } });
	return scope;
}

function loadTavernHelperModule(source, scriptId, previewScope) {
	// Card pages may declare a lexical `$` that shadows window.jQuery.
	// Bind the managed MVU module to its runtime dependency, not page globals.
	if (scriptId === "__dsh_official_mvu__") source = "const $ = window.jQuery;\n" + source;
	if (previewScope && scriptId !== "__dsh_official_mvu__") source = "const window = (" + createTavernPreviewWindow.toString() + ")(globalThis); const parent = window, top = window, self = window;\n" + source;
	const sourceUrl = "dsh-tavern-script:" + encodeURIComponent(String(scriptId || "module"));
	const startedAt = window.performance && window.performance.now ? window.performance.now() : 0;
	async function loadFailure(event) {
		function safeUrl(value) {
			try { let url = new URL(value, document.baseURI); for(let i=0;i<4&&/^\/api\/dsh-tavern\/(?:static-assets|frame-assets\/)/.test(url.pathname)&&url.searchParams.has('url');i++)url=new URL(url.searchParams.get('url'),url); if (!/^https?:$/.test(url.protocol)) return ""; return (url.origin + url.pathname).slice(0, 500); } catch (_) { return ""; }
		}
		function safeMessage(value) {
			return String(value || "").replace(/https?:\/\/[^\s"'<>]+/gi, safeUrl).replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, "[REDACTED]").replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[REDACTED]").replace(/((?:api[-_]?key|access[-_]?token|password|secret|authorization)["']?\s*[=:]\s*["']?)[^\s,;"'<>]+/gi, "$1[REDACTED]").slice(0, 1000);
		}
		let references = Array.from(new Set(Array.from(String(source).matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?)(["'])([^"']+)\1/g),match=>safeUrl(match[2])).filter(Boolean))).slice(0, 8);
		let resources = [];
		try { resources = window.performance.getEntriesByType("resource").filter(function (entry) { return entry.startTime >= startedAt && entry.initiatorType === "script" && entry.responseStatus >= 400 && entry.responseStatus <= 599; }).slice(-8).map(function (entry) { return { url: safeUrl(entry.name), status: entry.responseStatus }; }).filter(function (entry) { return entry.url; }); } catch (_) {}
		try { const failures=await window.__dshTavernReadAssetFailures?.();if(failures?.length){resources=failures.slice(-8).map(entry=>({url:safeUrl(entry.url),status:entry.status,code:entry.code})).filter(entry=>entry.url);references=resources.map(entry=>entry.url);} } catch (_) {}
		const offline = window.navigator && window.navigator.onLine === false;
		const httpFailure = resources.some(function (entry) { return references.includes(entry.url); });
		const policyFailure=resources.find(entry=>["RESOURCE_FAKE_IP_DNS","RESOURCE_DNS_POLICY","TRUSTED_PROXY_CONNECTION_FAILED"].includes(entry.code));
		const reason = offline ? "offline" : policyFailure ? "network-policy" : httpFailure ? "http" : "unknown";
		const message = offline ? "浏览器当前离线，人物卡脚本依赖加载失败。请检查网络后刷新页面重试。" : policyFailure ? (policyFailure.code==="TRUSTED_PROXY_CONNECTION_FAILED"?"信任本机代理连接失败，请确认代理/TUN已启用且Fake-IP映射有效。":policyFailure.code==="RESOURCE_FAKE_IP_DNS"?"检测到旧版本的 Fake-IP 公共 DNS 解析错误，请刷新页面后重试。当前仅使用系统解析和本机代理。":"脚本依赖域名指向私网或保留地址，资源请求已被阻止。请检查代理或 DNS 配置。") : httpFailure ? "人物卡脚本依赖请求失败。请查看详情中的 HTTP 状态；资源恢复后刷新页面重试。" : "人物卡模块或依赖加载失败，暂不能确定原因。请查看详情；可检查网络，若持续失败请导出诊断包。";
		const error = new Error(message + " 该脚本功能可能不可用，变量脚本失败会影响初始化或校验。");
		error.dshTavernModuleFailure = { phase: "module-load", reason: reason, message: safeMessage(event && event.message), references: references, resources: resources };
		return error;
	}
	return new Promise(function (resolve, reject) {
		const element = document.createElement("script");
		const completionKey = "__dshTavernModuleComplete_" + Math.random().toString(36).slice(2);
		let settled = false;
		function finish(error) {
			if (settled) return;
			settled = true;
			window.removeEventListener("error", onError);
			delete window[completionKey];
			element.remove();
			if (error) reject(error); else resolve();
		}
		function onError(event) {
			if (String(event.filename || "").startsWith("dsh-tavern-script:") && event.filename !== sourceUrl) return;
			const message = String(event.error && event.error.message || event.message || "");
			if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message)) void loadFailure({ message: message }).then(finish);
			else finish(event.error || new Error(event.message || "人物卡模块或依赖加载失败"));
		}
		window[completionKey] = function () { finish(); };
		window.addEventListener("error", onError);
		element.onerror = function (event) {
			if (event && (event.error || event.message)) { onError(event); return; }
			void loadFailure(event).then(finish);
		};
		element.type = "module";
		// Inline modules inherit srcdoc's document base. Native imports retain
		// bindings/re-exports and dynamic imports can resolve local cache URLs.
		// A completion footer waits for top-level await (a load event does not).
		element.textContent = String(source) + "\n;window[" + JSON.stringify(completionKey) + "]?.();\n//# sourceURL=" + sourceUrl + "\n";
		try { document.body.appendChild(element); } catch (error) { finish(error); }
	});
}
