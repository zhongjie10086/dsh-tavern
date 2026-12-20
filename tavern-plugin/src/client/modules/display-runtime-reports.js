// Keep every frame's original deadline and cancellation handle. A busy page
// can have several expired timers before the first callback gets to run.
const pendingTavernDisplayReports = new Set();

function createTavernDisplayReporter(host, invoke) {
    let pending = null;
    function now() { return host.performance?.now?.() ?? Date.now(); }
    function cancel() {
        if (!pending) return;
        host.clearTimeout(pending.timer);
        pendingTavernDisplayReports.delete(pending);
        pending = null;
    }
    function schedule(props, runtime, current) {
        if (!pending) {
            const job = { host, invoke, cancel };
            pending = job;
            pendingTavernDisplayReports.add(job);
            job.timer = host.setTimeout(() => flush(job), 1000);
            job.deadline = now() + 1000;
        }
        pending.props = props;
        pending.current = current;
        pending.report = {
            partIndex: props.partIndex,
            runtime: Object.assign({}, runtime, {
                panelId: props.panelId || "",
                placement: props.placement || (props.persistent ? "sidebar" : "message")
            })
        };
    }
    async function flush(first) {
        if (pending !== first) return;
        const at = now(), { sessionId, turn } = first.props;
        const jobs = [first];
        const isHead = pendingTavernDisplayReports.values().next().value === first;
        first.cancel();
        if (!first.current()) return;
        const positions = new Set();
        let units = 0;
        // Use only the contiguous, already due prefix. Never turn an in-flight
        // request, another session or the same locator into a batch member.
        function fits(report) {
            const { partIndex, runtime } = report;
            if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex > 100 ||
                !/^[a-zA-Z0-9_-]{0,80}$/.test(runtime.panelId)) return false;
            const key = partIndex + ":" + runtime.panelId;
            if (positions.has(key)) return false;
            positions.add(key);
            // JSON UTF-8 takes at most three bytes per UTF-16 unit. Reserve
            // ample room for the host envelope under the 8 MiB HTTP limit.
            try { units += JSON.stringify(report).length; } catch { return false; }
            return units <= 2 * 1024 * 1024;
        }
        for (const next of pendingTavernDisplayReports) {
            if (!isHead || jobs.length === 16 || next.host !== host || next.invoke !== invoke ||
                next.props.sessionId !== sessionId || next.props.turn !== turn ||
                next.deadline > at || !next.current()) break;
            if ((jobs.length === 1 && !fits(first.report)) || !fits(next.report)) break;
            jobs.push(next);
            next.cancel();
        }
        function failed(job, error) {
            if (job.current()) tavernErrorHub.report("显示诊断", error, { sessionId });
        }
        try {
            if (jobs.length === 1) {
                await invoke("captureDisplayRuntime", { turn, ...first.report }, sessionId);
            } else {
                const reply = await invoke("captureDisplayRuntime", { turn, reports: jobs.map(job => job.report) }, sessionId);
                jobs.forEach((job, i) => {
                    const result = reply?.results?.[i];
                    if (result?.error) failed(job, new Error(result.error));
                    else if (result?.turn !== turn || result.partIndex !== job.report.partIndex || typeof result.captured !== "boolean")
                        failed(job, new Error("显示诊断缺少对应帧的回执"));
                });
            }
        } catch (error) {
            for (const job of jobs) failed(job, error);
        }
    }
    return { cancel, schedule };
}
