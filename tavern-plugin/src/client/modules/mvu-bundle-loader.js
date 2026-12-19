// Only downloading is repeatable. Once evaluation starts, its effects are unknown.
function createMvuBundleLoader(options) {
	const delays = options.retryDelays || [1000, 2000];
	let disposed = false, pending = null, resume = null, cancel = null;
	const loadId = "mvu-load-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
	let cycle = 0, attemptNumber = 0, diagnosticCount = 0;
	function observe(phase, extra) {
		try {
			if (!options.onDiagnostic || diagnosticCount++ >= 64) return;
			const result = options.onDiagnostic(Object.assign({ loadId: loadId, phase: phase, cycle: cycle, attempt: attemptNumber, at: Date.now() }, extra));
			if (result && typeof result.catch === "function") result.catch(function () {});
		} catch (_) {} // Observers must never alter loading, retries or the original error.
	}
	function responseDetails(response) {
		const details = {};
		try {
			if (Number.isFinite(response.status)) details.httpStatus = response.status;
			details.redirected = response.redirected === true;
			if (response.url) details.responsePath = new URL(response.url).pathname;
			if (response.headers) {
				details.contentType = String(response.headers.get("content-type") || "").slice(0, 120);
				const length = response.headers.get("content-length");
				if (length !== null && /^\d+$/.test(length)) details.contentLength = Number(length);
			}
		} catch (_) {}
		return details;
	}
	function bodyDetails(source) {
		const details = { receivedChars: source.length, bodyKind: source.length > 16384 ? "not-inspected-large" : "unclassified" };
		try {
			// Only inspect bounded error envelopes; never log source, body previews or JSON extras.
			if (source.length <= 16384) {
				if (source.trim() === "forbidden") details.bodyKind = "forbidden";
				else {
					const value = JSON.parse(source);
					details.bodyKind = "json";
					if (value && value.ok === false) {
						details.bodyKind = "json-error";
						if (typeof value.error === "string") details.serverError = value.error.slice(0, 2000);
					}
				}
			}
		} catch (_) {}
		return details;
	}
	async function readErrorBody(response) {
		const limit = 16384;
		if (!response.body || typeof response.body.getReader !== "function") {
			const text = typeof response.text === "function" ? await response.text() : "";
			return text.length <= limit ? text : "";
		}
		const reader = response.body.getReader(), decoder = new TextDecoder();
		let text = "", bytes = 0;
		try {
			while (true) {
				const chunk = await reader.read();
				if (chunk.done) return text + decoder.decode();
				bytes += chunk.value.byteLength;
				if (bytes > limit) return "";
				text += decoder.decode(chunk.value, { stream: true });
			}
		} finally { try { Promise.resolve(reader.cancel()).catch(function () {}); reader.releaseLock(); } catch (_) {} }
	}
	function check() { if (disposed) throw new Error("MVU loader disposed"); }
	function state(value) { if (!disposed && options.onState) options.onState(value); }
	function wait(delay) {
		return new Promise(function (resolve, reject) {
			let timer;
			function finish(error) { clearTimeout(timer); cancel = null; resume = null; if (error) reject(error); else resolve(); }
			cancel = function () { finish(new Error("MVU loader disposed")); };
			if (delay === null) resume = function () { finish(); };
			else timer = setTimeout(finish, delay);
		});
	}
	async function download(url) {
		const controller = new AbortController();
		const startedAt = Date.now();
		let details = {};
		let failureStep = "fetch";
		let timer;
		try {
			observe("download-started");
			return await Promise.race([
				Promise.resolve().then(async function () {
					check();
					const response = await options.fetch(url, { signal: controller.signal, cache: "no-store" });
					details = responseDetails(response);
					failureStep = "http-status";
					if (!disposed && !controller.signal.aborted) observe("download-response", details);
					failureStep = "response-body";
					const isJavaScript = /^(?:application|text)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/i.test(details.contentType || "");
					const source = response.ok && isJavaScript ? await response.text() : await readErrorBody(response);
					const body = bodyDetails(source);
					if (!disposed && !controller.signal.aborted) observe("download-completed", Object.assign({}, details, body, { durationMs: Date.now() - startedAt }));
					failureStep = "response-validation";
					if (!response.ok || !isJavaScript || body.bodyKind === "json-error" || body.bodyKind === "json" || body.bodyKind === "forbidden" || /^\s*<(?:!doctype\s+html|html)\b/i.test(source)) {
						const reason = body.serverError || (body.bodyKind === "forbidden" ? "访问被拒绝（forbidden）" : !response.ok ? "HTTP " + response.status : "响应不是 MVU JavaScript（Content-Type: " + (details.contentType || "未提供") + "）");
						throw new Error("MVU 下载失败：" + reason);
					}
					return source;
				}),
				new Promise(function (_resolve, reject) {
					cancel = function () { controller.abort(); reject(new Error("MVU loader disposed")); };
					timer = setTimeout(function () { controller.abort(); reject(new Error("MVU 下载超时")); }, options.timeoutMs || 10000);
				})
			]);
		} catch (error) {
			observe(disposed ? "disposed" : "download-failed", Object.assign({}, details, { failureStep: failureStep, durationMs: Date.now() - startedAt, errorName: String(error.name || ""), message: String(error.message || error).slice(0, 2000) }));
			throw error;
		} finally { clearTimeout(timer); cancel = null; }
	}
	async function run(url) {
		while (true) {
			cycle++;
			for (let attempt = 0; attempt <= delays.length; attempt++) {
				attemptNumber = attempt + 1;
				check();
				state({ phase: "loading", attempt: attempt + 1, canRetry: false });
				let source;
				try { source = await download(url); }
				catch (error) {
					check();
					if (attempt < delays.length) { observe("retry-scheduled", { delayMs: delays[attempt] }); await wait(delays[attempt]); continue; }
					const waiting = wait(null);
					observe("retry-exhausted");
					state({ phase: "failed", attempt: attempt + 1, canRetry: true, error: String(error.message || error).slice(0, 4000) });
					await waiting;
					break;
				}
				check();
				state({ phase: "evaluating", canRetry: false });
				// Never catch evaluation errors in the download retry loop.
				const startedAt = Date.now();
				observe("execution-started");
				try {
					const result = await options.evaluate(source);
					observe("execution-completed", { durationMs: Date.now() - startedAt });
					return result;
				} catch (error) {
					observe("execution-failed", { durationMs: Date.now() - startedAt, errorName: String(error.name || ""), message: String(error.message || error).slice(0, 2000) });
					throw error;
				}
			}
		}
	}
	return Object.freeze({
		load: function (url) { if (!pending) pending = run(url); return pending; },
		retry: function () { if (disposed || !resume) return false; observe("manual-retry"); resume(); return true; },
		dispose: function () { disposed = true; if (cancel) cancel(); }
	});
}
