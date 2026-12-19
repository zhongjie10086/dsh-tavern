function tavernCocktailChatSettings(view) {
  const settings=view?.tavernHelper?.extensionSettings;
  for(const script of view?.tavernHelperScripts||[]){
    const own=settings?.[script.id]?.['st-chat-render-optimizer'];
    if(script.enabled!==false && script.cocktailChat===true && own?.enabled!==false)return own||{};
  }
  return null;
}

// Bound initial story rendering independently of host child-slot ownership.
// Only explicit input expands history; canonical records are never changed.
function createTavernHistoryViewport(initialLimit = 20) {
    const entries = new Map(), listeners = new Set(), limits = new Map(), preferences=new Map();
    let snapshot = new Set();
    function publish(next, force = false) {
        if (!force && next.size === snapshot.size && [...next].every(key => snapshot.has(key))) return;
        const previous = snapshot;
        snapshot = new Set(next);
        for (const key of previous) if (!next.has(key)) entries.get(key)?.release();
        listeners.forEach(fn => fn());
    }
    function ordered(sessionId) {
        return [...entries.values()].filter(item => item.sessionId === sessionId).sort((a, b) => a.turn - b.turn);
    }
    function select(sessionId) {
        const rows = ordered(sessionId);
        const preference=preferences.get(sessionId);
        let budget=limits.get(sessionId)??preference?.initial??initialLimit, first=rows.length;
        while(first>0&&budget>0){
            const row=rows[--first];
            // The optimizer counts messages. Keep the whole boundary turn when
            // the budget falls between its user and assistant nodes.
            budget-=preference?Math.max(1,row.kinds.size):1;
        }
        publish(new Set([...snapshot].filter(key => entries.get(key)?.sessionId !== sessionId).concat(rows.slice(first).map(item => item.key))), true);
    }
    return {
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        snapshot() { return snapshot; },
        registered(key) { return entries.has(key); },
        configure(sessionId,initial,batch) {
            const previous=preferences.get(sessionId);
            if(previous?.initial===initial&&previous?.batch===batch)return;
            if(initial===undefined)preferences.delete(sessionId);
            else preferences.set(sessionId,{initial,batch});
            limits.delete(sessionId);select(sessionId);
        },
        register(sessionId, turn, release, kind='assistant') {
            const key = JSON.stringify([sessionId, turn]);
            let item = entries.get(key);
            const added = !item;
            
            if (!item) { item = { key, sessionId, turn, release, mounts: 0,kinds:new Map() }; entries.set(key, item); }
            const previous=item.kinds.get(kind)||0;
            item.kinds.set(kind,previous+1);
            item.mounts++;
            if (added||(!previous&&preferences.has(sessionId))) select(sessionId);
            return () => {
                const count=item.kinds.get(kind)-1;
                if(count)item.kinds.set(kind,count);else item.kinds.delete(kind);
                if (--item.mounts > 0) {if(!count&&preferences.has(sessionId))select(sessionId);return}
                item.release();
                entries.delete(key);
                if (!ordered(sessionId).length) {limits.delete(sessionId);preferences.delete(sessionId)}
                publish(new Set([...snapshot].filter(k => k !== key)));
                if(preferences.has(sessionId))select(sessionId);
            };
        },
        more(sessionId) {
            const p=preferences.get(sessionId);
            limits.set(sessionId, (limits.get(sessionId)??p?.initial??initialLimit)+(p?.batch??initialLimit));
            select(sessionId);
        },
        latest(sessionId) { limits.delete(sessionId); select(sessionId); },
        expanded(sessionId) { return (limits.get(sessionId)||0)>(preferences.get(sessionId)?.initial??initialLimit); },
        first(sessionId, turn) { return ordered(sessionId).find(item => snapshot.has(item.key))?.turn === turn; },
        hasEarlier(sessionId, turn) {
            const rows = ordered(sessionId), selected = rows.filter(item => snapshot.has(item.key));
            return selected[0]?.turn === turn && rows[0]?.turn < turn;
        },
        key(sessionId, turn) { return JSON.stringify([sessionId, turn]); }
    };
}
const tavernHistoryViewport = createTavernHistoryViewport();

function TavernWindowedNode(props) {
    const ref = React.useRef(null);
    const state = useLiveTavernView(props.sessionId);
    const rawTurn = Number(props.node.location?.turn?.turn || 0);
    const mappedTurn = props.node.kind === "user" ? rawTurn : tavernStoryTurnForDshTurn(state.view, rawTurn);
    const native = tavernNativeMessageState(state.view, props.node.data, mappedTurn);
    const turn = native.turn;
    const managed = isPlayMode(state.view?.mode) && !native.hidden;
    const settings=tavernCocktailChatSettings(state.view);
    const count=n=>Number.isSafeInteger(n)&&n>0?n:20;
    const initial=settings?(settings.enablePagedRender===false?Infinity:count(settings.initialRenderCount)):undefined;
    const batch=settings?count(settings.loadMoreBatchSize):undefined;
    const key = tavernHistoryViewport.key(props.sessionId, turn);
    const selected = React.useSyncExternalStore(tavernHistoryViewport.subscribe, tavernHistoryViewport.snapshot).has(key);
    const panels = React.useSyncExternalStore(tavernPanelRegistry.subscribe, tavernPanelRegistry.inspect);
    const pinned = panels.some(panel => panel.pinned && panel.sessionId === props.sessionId && panel.turn === turn);
    React.useLayoutEffect(()=>{if(managed)tavernHistoryViewport.configure(props.sessionId,initial,batch)},[key,managed,initial,batch]);
    React.useLayoutEffect(() => managed ? tavernHistoryViewport.register(props.sessionId, turn, () => {},props.node.kind) : undefined, [key, managed,props.node.kind]);
    // The first published story snapshot may map a live host step to a different
    // turn. Keep the already mounted body until the new key's layout registration
    // has refreshed the window. Hidden rows and other host steps never inherit it.
    const previous = React.useRef(null);
    const remapping = managed && props.node.kind === 'assistant-step' && previous.current?.selected &&
        previous.current.key !== key && !tavernHistoryViewport.registered(key) && previous.current.sessionId === props.sessionId &&
        previous.current.nodeKey === props.node.key && previous.current.rawTurn === rawTurn;
    React.useLayoutEffect(() => {
        previous.current = { key, sessionId: props.sessionId, nodeKey: props.node.key, rawTurn, selected: managed && selected };
    }, [key, managed, selected, rawTurn, props.node.key]);
    // Wait for the shared view once; mounting every body before it resolves defeats the window.
    if (!state.view && state.phase === "connecting") return null;
    if (native.hidden) return null;
    if (!managed) return React.createElement(props.bodyComponent, props);
    const active = selected || pinned || remapping;
    const controls = props.node.kind !== "user" && tavernHistoryViewport.first(props.sessionId, turn);
    function more() {
        const node = ref.current, top = node?.getBoundingClientRect().top;
        const scroller = node?.closest("[data-conversation-scroll]");
        tavernHistoryViewport.more(props.sessionId);
        requestAnimationFrame(() => {
            if (node?.isConnected && scroller) scroller.scrollTop += node.getBoundingClientRect().top - top;
        });
    }
    function latest() {
        const scroller = ref.current?.closest("[data-conversation-scroll]");
        tavernHistoryViewport.latest(props.sessionId);
        requestAnimationFrame(() => { if (scroller?.isConnected) scroller.scrollTop = scroller.scrollHeight; });
    }
    return React.createElement("div", { ref, "data-tavern-history-turn": turn, hidden: !active },
        active ? React.createElement(React.Fragment, null,
            controls ? React.createElement("div", { className: "dsh-tavern-history-controls" },
                tavernHistoryViewport.hasEarlier(props.sessionId, turn) ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: more }, settings?"加载更多（"+batch+" 条）":"加载更多（20 轮）") : null,
                tavernHistoryViewport.expanded(props.sessionId) ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: latest }, settings?"回到最新（"+initial+" 条）":"回到最新（20 轮）") : null) : null,
            React.createElement(props.bodyComponent, props)) : null);
}
