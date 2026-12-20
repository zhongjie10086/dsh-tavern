// JSON.stringify emits compact keys. An object literal treats "__proto__"
// specially, so parse that case as data. Ordinary rows need no second parse.
function tavernScriptJsonExpression(json) {
    const source = json.includes('"__proto__":') ? 'JSON.parse(' + JSON.stringify(json) + ')' : json;
    return source.replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
// Only detached, decorated host rows reach this path. Leave placeholders in
// their original key positions and keep the index list outside user data.
function tavernScriptHistoryExpression(rows, signatures) {
    const aliases = [];
    const parts = rows.map((row, index) => {
        if (!Object.hasOwn(row, "message") || typeof row.message !== "string" ||
            !Object.hasOwn(row, "mes") || row.mes !== row.message ||
            !Object.hasOwn(row, "swipes") || !Array.isArray(row.swipes) ||
            row.swipes.length !== 1 || row.swipes[0] !== row.message) return signatures[index];
        aliases.push(index);
        return JSON.stringify({...row, mes: null, swipes: null});
    });
    // Only the document receives HTML escaping and per-frame asset scoping.
    // The load snapshot must carry the original host strings.
    const json = "[" + parts.join(",") + "]";
    const source = tavernScriptJsonExpression(json);
    if (!aliases.length) return {literal: source};
    return {
        literal: "(" + restoreTavernScriptHistory.toString() + ")(" + source + "," + JSON.stringify(aliases) + ")",
        compact: {json, aliases, signatures}
    };
}
function buildTavernHelperScriptParts(input) {
	if(input.assetAccess) input = Object.assign({},input,{scripts:(input.scripts || (input.script ? [input.script] : [])).map(script=>Object.assign({},script,{content:scopeTavernAssetText(rewriteTavernStaticMarkup(script.content || ''),input.assetAccess)}))});
	const scripts = Array.isArray(input && input.scripts)
		? input.scripts
		: (input && input.script ? [input.script] : []);
	// A published digest has a UI classification from the source cache. Legacy
	// digest-only clients have no such proof and retain the complete loader.
	const unknown = scripts.some(s=>s.sourceDigest && !Object.hasOwn(s,'uiKind') && !s.content);
	const github = unknown || scripts.some(s=>s.uiKind==='extension-github' || /__dshInstallGithubExtension\b/.test(s.content || ''));
	const sp = unknown || scripts.some(s=>s.id==='extension-sp-database' || s.uiKind==='extension-sp-database' || /__dshInstallExtensionHost\b/.test(s.content || ''));
	const features=scripts.map(s=>s.stFeatures||(s.sourceDigest&&!s.content ?
		{modules:true,dom:true,whitebox:true} : tavernStFeatures(s.content||'')));
	const card=unknown||(!github&&!sp);
	const esm=card && features.some(f=>f.modules);
	const dom=card && features.some(f=>f.dom);
	const metadata = {
		...(esm ? {stModules:tavernStModuleCatalog()} : {}),
		token: String(input && input.token || ""),
		relayEvents: input.relayEvents === true,
                background: input.background === true,
                persistentOwner: input.persistentOwner === true,
                ...(input.spUnload?{spUnload:input.spUnload}:{}),
                extensionDownloads:scripts.some(s=>s.uiKind==='extension-github'),
                trustedHostDocument: input.trustedCardMode===true&&!scripts.some(s=>s.uiKind||s.originalUi),
                trustedResource:input.trustedCardMode === true,
                requiresComposer: (input.background!==true||input.persistentOwner===true&&scripts.length===1&&scripts[0].id==='extension-sp-database') && !input.previewScope && scripts.some((s,i)=>s.uiKind||s.originalUi||features[i].composer),
		officialMvu: input.officialMvu === true || scripts.some(function (script) { return script && ["official-mvu", "card-mvu"].includes(script.system); }),
                mvuCoreId: input.mvuCoreId || scripts.find(script => ["official-mvu", "card-mvu"].includes(script.system))?.id || "",
                mvuReady: input.mvuReady && typeof input.mvuReady === "object" ? { events: Object.assign({}, input.mvuReady.events) } : null,
                mvuVersionSelection: scripts.find(script => ["official-mvu", "card-mvu"].includes(script.system))?.mvuVersionSelection || null,
		scripts: scripts.map(function (script) {
			return {
				id: String(script && script.id || ""),
				name: String(script && script.name || ""),
				info: String(script && script.info || ""),
				buttons: Array.isArray(script && script.buttons) ? script.buttons : [],
				system: String(script && script.system || ""),requiresNativePresetApi:script.requiresNativePresetApi===true||(!String(script.content||"").includes("tavernOriginalUi: extension-github")&&/\bgetPresetManager\b/.test(script.content||"")),requiresPresetApi:script.requiresPresetApi===true||script.uiKind==="preset"||/\b(getPreset|getPresetNames|replacePreset|createOrReplacePreset|updatePresetWith|getLoadedPresetName|loadPreset)\b/.test(script.content||"")
			};
		})
	};
	const context = input && input.context && typeof input.context === "object" ? input.context : {};
    const rows = Object.getOwnPropertyDescriptor(context, "messages")?.value;
    const history = scriptHistoryEncoding(rows);
    let safeContext;
    if (history) {
        history.document ||= tavernScriptHistoryExpression(rows, history.signatures);
        if (history.document.compact && !metadata.background && !metadata.persistentOwner) metadata.compactHistory = 1;
        const fields = tavernScriptJsonExpression(JSON.stringify({...context, messages: null}));
        safeContext = 'Object.assign(' + fields + ',{messages:' + history.document.literal + '})';
    } else {
        safeContext = tavernScriptJsonExpression(JSON.stringify(context));
    }
	const safeMetadata = JSON.stringify(metadata).replace(/</g, "\\u003c");
	const bootstrap = '(' + tavernHelperScriptBootstrap.toString() + ')(' + safeMetadata + ',' + safeContext + ',{'
		+ 'createInitializationTiming:' + createTavernInitializationTiming.toString() + ','
		+ 'installMvuGlobalDependency:' + installTavernMvuGlobalDependency.toString() + ','
                + 'validateMvuRuntime:' + validateTavernMvuRuntime.toString() + ','
		+ 'createWriterContext:' + createTavernWriterContext.toString() + ','
		+ 'createTransport:' + createTavernHelperTransport.toString() + ','
		+ 'applyContextUpdate:(()=>{' + restoreTavernScriptHistory.toString() + ';return ' + applyTavernScriptContextUpdate.toString() + ';})(),'
		+ 'mvuOpeningReady:' + tavernMvuOpeningReady.toString() + ','
		+ 'createEvents:' + createTavernHelperEventBus.toString() + ','
		+ 'createPopup:' + createTavernHelperPopup.toString() + ','
		+ 'installCompatibility:' + installTavernCompatibilityDiagnostics.toString() + ','
		+ 'createChatData:' + createTavernChatDataFacade.toString() + ','
                + 'installSlash:function(options){return (' + installTavernSlash.toString() + ')(Object.assign({},options,{syntax:(' + createTavernSlashSyntax.toString() + ')()}));},assertSlash:' + assertTavernFrameSlash.toString() + ','
                + (esm || github ? 'installStModules:' + installTavernStModules.toString() + ',' : '')
                + (card && features.some(f=>f.whitebox) ? 'installWhitebox:' + installTavernWhitebox.toString() + ',' : '')
                + (dom ? 'installStDom:' + installTavernStDom.toString() + ',' : '')
                + (sp || github ? 'installExtensionHost:' + installTavernExtensionHost.toString() + ',' : '')
                + (sp ? 'createSpAuthorityBridge:' + createTavernSpAuthorityBridge.toString() + ',connectSpSingleAuthority:' + connectTavernSpSingleAuthority.toString() + ',' : '')
                + (github ? 'createCocktailChatView:' + createCocktailChatView.toString() + ',installGithubExtensionHost:' + installTavernGithubExtensionHost.toString() + ',' : '')
                + 'createDatabaseBridge:' + createTavernDatabaseBridge.toString() + ','
                + 'installUtilities:' + installTavernHelperUtilities.toString() + ','
                + 'installWorldbookLibrary:' + installTavernWorldbookLibrary.toString() + ','
                + 'createWorldbookTransfer:' + createTavernWorldbookTransfer.toString() + ','
                + 'installMirror:' + installTavernMirrorSource.toString() + ','
                + 'installScriptStorage:' + installTavernScriptStorage.toString() + ','
                + 'installPresetBridge:' + installTavernPresetBridge.toString() + ','
                + 'installNativePresetBridge:' + installTavernNativePresetBridge.toString() + ','
                + 'installComposer:' + installTavernScriptComposer.toString() + ','
                + 'installFileBridge:' + installTavernFileBridge.toString() + ','
                + 'installScriptLibraryBridge:' + installTavernScriptLibraryBridge.toString() + ','
                + 'installAudioBridge:' + installTavernHelperAudioBridge.toString() + ','
                + 'installGenerationBridge:' + installTavernGenerationBridge.toString() + ','
                + 'installSpHostGeneration:' + installTavernSpHostGeneration.toString() + ','
		+ 'installFacade:' + installTavernHelperFacade.toString() + '});';
	const modules = scripts.map(function (script) {
		return { id: String(script && script.id || ""), system: String(script && script.system || ""), mvuVersionSelection:script.mvuVersionSelection || null, mvuInitialization: script.mvuInitialization || null, sourceDigest: String(script && script.sourceDigest || ""), assetUrl: String(script && script.assetUrl || ""), content: String(script && script.content || "") };
	});
	const loaderSource = 'await window.__dshTavernHelperReady;\n'
		+ 'const createTavernPreviewWindow=' + createTavernPreviewWindow.toString() + ';\n'
		+ 'const loadModule=' + loadTavernHelperModule.toString() + ';\n'
		+ 'const createMvuLoader=' + createMvuBundleLoader.toString() + ';\n'
                + 'const ensureMvuDependencies=' + ensureTavernMvuDependencies.toString() + ';\n'
                + 'const validateMvuRuntime=' + validateTavernMvuRuntime.toString() + ';\n'
		+ 'const scripts=' + JSON.stringify(modules).replace(/</g, "\\u003c") + ';\n'
		+ 'const token=' + JSON.stringify(metadata.token) + ';\n'
		+ 'try{'
		+ (input && input.trustedCardMode ? 'const ensureHostJQuery=' + ensureTavernHostJQuery.toString() + ';await ensureHostJQuery(window.parent);const ensureHostJQueryUi=' + ensureTavernHostJQueryUi.toString() + ';await ensureHostJQueryUi(window.parent);window.$=window.jQuery=window.parent.jQuery;const installHostFacade=' + installTavernTrustedHostFacade.toString() + ';const releaseHostFacade=installHostFacade(window.parent,window,0,{mvuOpening:true});window.addEventListener("pagehide",releaseHostFacade,{once:true});window.addEventListener("unload",releaseHostFacade,{once:true});\n' : '')
		+ 'for(const script of scripts){window.__dshTavernHelperSetCurrentScript(script.id);try{'
                + 'const isMvuCore=["official-mvu","card-mvu"].includes(script.system);if(isMvuCore)await window.__dshTavernInitializationTiming.wait("mvu-dependencies",ensureMvuDependencies(),script.id);'
		+ 'if(script.system==="official-mvu"&&script.assetUrl){await window.__dshTavernInitializationTiming.wait("mvu-dependencies",ensureMvuDependencies(),script.id);const loader=createMvuLoader({fetch:window.fetch.bind(window),evaluate:source=>loadModule(source,script.id),onDiagnostic(diagnostic){parent.postMessage({type:"dsh-tavern-mvu-load-diagnostic",token,diagnostic},"*");},onState(state){parent.postMessage({type:"dsh-tavern-mvu-load-state",token,state},"*");}});'
		+ 'const retry=event=>{if(event.source===parent&&event.data?.token===token&&event.data.type==="dsh-tavern-mvu-reload")loader.retry();};'
		+ 'window.addEventListener("message",retry);window.addEventListener("pagehide",()=>loader.dispose(),{once:true});'
		+ 'try{await loader.load(new URL(script.assetUrl,document.baseURI).href);}finally{window.removeEventListener("message",retry);}}else {if(typeof parent!=="undefined")parent.postMessage({type:"dsh-tavern-helper-initialization-progress",token,stage:"source"},"*");const source=await window.__dshTavernInitializationTiming.wait("script-source",script.sourceDigest ? window.__dshTavernReadScriptSource(script.sourceDigest) : Promise.resolve(script.content),script.id);const gate=!isMvuCore&&' + JSON.stringify(metadata.officialMvu) + '&&script.mvuInitialization?.requiresCore!==false?(script.mvuInitialization?.coreStart==="attempt"?"attempt":true):false;if(gate)parent.postMessage({type:"dsh-tavern-helper-initialization-progress",token,stage:gate==="attempt"?"mvu-gate-attempt":"mvu-gate"},"*");await window.__dshTavernStartCompanion(()=>{parent.postMessage({type:"dsh-tavern-helper-initialization-progress",token,stage:"module"},"*");return window.__dshTavernInitializationTiming.wait("companion-module",loadModule(source,script.id,' + (input && input.previewScope === true ? 'true' : 'false') + '),script.id);},gate);}'
		+ 'if(isMvuCore){await window.waitGlobalInitialized("Mvu");const diagnostic=validateMvuRuntime(window.Mvu,script.mvuVersionSelection);parent.postMessage({type:"dsh-tavern-mvu-load-diagnostic",token,diagnostic},"*");}window.__dshTavernHelperSubscriptionsReady(script.id);'
		+ '}catch(error){window.__dshTavernHelperSubscriptionsFailed(script.id,error);}}}catch(error){for(const script of scripts)window.__dshTavernHelperSubscriptionsFailed(script.id,error);}finally{' + (metadata.relayEvents ? '' : 'window.__dshTavernResolveCompanionScriptsReady();') + '}';
	const moduleUrl = "data:text/javascript;base64," + encodeTavernScriptSource(loaderSource);
	return {
		head: tavernIconDependencies()
		+ tavernStaticAssetShim()
		+ tavernHelperScriptDependencies()
		+ '<script data-dsh-tavern-helper-script>' + bootstrap + '<\/script>',
		body: '<div id="extensionsMenu" aria-label="脚本扩展菜单"></div><div id="extensions_settings2" hidden><select id="world_info_sort_order"><option value="13">自定义排序</option></select></div><div id="tavern_helper" hidden></div><script type="module" src="' + moduleUrl + '"><\/script>'
	};
        }

        function buildTavernHelperScriptDocument(input) {
	const parts = buildTavernHelperScriptParts(input);
	return '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">'
		+ tavernFrameCsp(input)
		+ tavernFrameAssetBootstrap(input.assetAccess) + scopeTavernAssetText(parts.head,input.assetAccess) + '</head><body>' + parts.body + '</body></html>';
        }
